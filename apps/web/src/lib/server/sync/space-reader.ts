import { isLexMap } from '@atproto/lex-data';
import { type JsonValue, jsonToLex } from '@atproto/lex-json';
import { RECORD_MAC_PROFILE, SpaceMacError, SpaceRepoVerificationError, verifyRecord } from '@atproto/space';
import { isSpaceAtUriString } from '@atproto/syntax';
import PQueue from 'p-queue';
import { z } from 'zod';
import { readAnswer, type SpaceCredentialManager, XrpcResponseError } from '../atproto/credentials';
import type { IdentityResolver } from '../atproto/identity';
import { isTooDeep, RecordValidationError, TOO_DEEP } from '../atproto/lexicons';
import type { StoredRecord } from '../atproto/repo-client';
import { currentSpaceUris, parseSpaceUri, spaceRecordUri } from '../atproto/spaces';
import { NotFoundError, UserError } from '../core';
import type { Logger } from '../logger';
import { isRepoUnavailable, listWritersOutput, MAX_PAGES, REPO_WRITE } from './engine';
import { downloadRepo } from './repo-archive';

/** A record in a space, with the writer whose repo holds it. */
export type SpaceRecord = StoredRecord & { repo: string };

/** What reads a space's records on demand. */
export type SpaceReads = Pick<SpaceReader, 'list' | 'get'>;

/** What com.atproto.space.getRecord answers, kept as JSON for validateRecord. */
const spaceRecordOutput = z.object({ uri: z.string(), cid: z.string(), value: z.record(z.string(), z.json()) });

/**
 * A space read that failed because a host is down, refused, or answered with something that doesn't check out. Pages
 * show it as it is: a read that comes back empty would say the space has nothing in it.
 */
export class SpaceUnavailableError extends UserError {
	constructor(
		readonly space: string,
		cause: unknown
	) {
		super("This space can't be read right now. Try again in a few minutes.", 503);
		this.name = 'SpaceUnavailableError';
		this.cause = cause;
	}
}

/**
 * A read of a space its authority says isn't there: deleted, or never was. A 404; a page with a gone path can show a
 * deleted one as 410.
 */
export class SpaceNotFoundError extends NotFoundError {
	constructor(
		readonly space: string,
		readonly deleted: boolean,
		cause: unknown
	) {
		super(deleted ? 'This space was deleted.' : "This space doesn't exist.");
		this.name = 'SpaceNotFoundError';
		this.cause = cause;
	}
}

/** The methods only a space's authority answers. A writer's repo host saying a space is gone says nothing about it. */
const AUTHORITY_METHODS = new Set(['com.atproto.space.authorizeSpaceSync', 'com.atproto.space.listWriters']);

const SPACE_GONE = new Set(['SpaceDeleted', 'SpaceNotFound']);

/**
 * Reads a space's records on demand, straight from the space with the root's credential: its writers from the
 * authority's `listWriters`, and each writer's records from their repo host, checked against a MAC keyed to their KEM
 * key as the syncer checks them. Nothing it reads is stored.
 */
export class SpaceReader {
	/** Writers' repos read at once, across every read, so one large space can't flood the hosts. */
	private readonly queue = new PQueue({ concurrency: 4 });

	constructor(
		private readonly deps: {
			credentials: SpaceCredentialManager;
			identity: IdentityResolver;
			logger: Logger;
			/** The most listWriters pages one read takes, MAX_PAGES unless a test needs a host's endless listing short. */
			maxPages?: number;
		}
	) {}

	/** Every record in `collection` across the space's writers. A writer whose account is down is left out. */
	async list(input: { space: string; collection: string }): Promise<SpaceRecord[]> {
		const { space, collection } = input;
		const ref = parseSpaceUri(space);

		if (!ref) throw new Error(`Not a space URI: ${space}`);

		return this.reading(space, collection, async () => {
			const writers = await this.writers(space, ref.authority);

			const repos = await Promise.all(
				writers.map((repo) => this.queue.add(() => this.listRepo(space, repo, collection)))
			);

			return repos.flat();
		});
	}

	/**
	 * One record, checked against its MAC; null if there's none. A MAC that doesn't verify may mean the writer's KEM key
	 * rotated, so it's read once more with a refreshed one first.
	 */
	async get(input: { space: string; repo: string; collection: string; rkey: string }): Promise<StoredRecord | null> {
		const uri = spaceRecordUri(input.space, input.repo, input.collection, input.rkey);
		const nsid = 'com.atproto.space.getRecord';

		if (!isSpaceAtUriString(uri)) throw new Error(`Not a space record URI: ${uri}`);

		return this.reading(input.space, input.collection, async () => {
			try {
				return await this.deps.credentials.readVerified(input.repo, async ({ pds }, kemKey) => {
					const { response, mac } = await this.deps.credentials.macRequest({
						space: input.space,
						service: pds,
						audience: input.repo,
						nsid,
						params: input,
						mac: { profile: RECORD_MAC_PROFILE, kemKey }
					});

					const text = await response.text();
					const body: JsonValue = readAnswer(nsid, () => JSON.parse(text));

					// z.json() and jsonToLex recurse, so the record, one level into the body, is checked with a stack first.
					if (isTooDeep(body, 0)) throw new RecordValidationError(input.collection, TOO_DEEP);
					const record = readAnswer(nsid, () => spaceRecordOutput.parse(body));
					// verifyRecord re-encodes the value to check its CID, so it needs the CIDs and bytes decoded.
					const value = jsonToLex(record.value);

					if (!isLexMap(value)) throw new SpaceMacError('record value does not match its MAC');

					try {
						await verifyRecord({ ...record, value }, { uri, ...mac });
					} catch (error) {
						// A MAC that doesn't verify stays a SpaceMacError, so the KEM key is refreshed. Another record than the
						// one asked for is an answer the host shouldn't give.
						if (!(error instanceof SpaceRepoVerificationError)) throw error;
						throw new XrpcResponseError(502, 'InvalidResponse', error.message, nsid);
					}

					return { ...record, value: currentSpaceUris(record.value) };
				});
			} catch (error) {
				// A record that isn't there comes back as 400 RecordNotFound.
				if (error instanceof XrpcResponseError && error.error === 'RecordNotFound') return null;
				throw error;
			}
		});
	}

	/**
	 * Runs `read`, turning a host's failure into a SpaceUnavailableError, or into a SpaceNotFoundError when the space's
	 * authority says it's gone. A record too deep to check is the record's.
	 */
	private async reading<T>(space: string, collection: string, read: () => Promise<T>): Promise<T> {
		try {
			return await read();
		} catch (error) {
			if (error instanceof RecordValidationError) throw error;

			const isGone =
				error instanceof XrpcResponseError && AUTHORITY_METHODS.has(error.nsid ?? '') && SPACE_GONE.has(error.error);

			if (isGone) {
				this.deps.logger.info('read a space its authority says is gone', { reason: error.error, space });
				throw new SpaceNotFoundError(space, error.error === 'SpaceDeleted', error);
			}

			// The space and collection, not the repo: the line this lands on can name who is reading.
			this.deps.logger.warn('could not read a space', { err: error, space, collection });
			throw new SpaceUnavailableError(space, error);
		}
	}

	/** The repos in the space's writer set, as its authority lists them. */
	private async writers(space: string, authorityDid: string): Promise<string[]> {
		// An authority's PDS is its space host.
		const authority = await this.deps.identity.resolve(authorityDid);
		const maxPages = this.deps.maxPages ?? MAX_PAGES;
		const writers = new Set<string>();
		let cursor: string | undefined;

		for (let pages = 1; ; pages++) {
			const page = await this.deps.credentials.query({
				space,
				service: authority.pds,
				audience: authorityDid,
				nsid: 'com.atproto.space.listWriters',
				params: { space, limit: 500, cursor },
				schema: listWritersOutput
			});

			// A repo removed from the writer set isn't a writer any more, so its records aren't read.
			for (const { $type, repo, repoRev } of page.repos) if ($type === REPO_WRITE && repoRev) writers.add(repo);

			if (!page.cursor) return [...writers];

			// Some writers would be missing, and a list short of them reads as complete.
			if (pages === maxPages) throw new Error(`The writer list ran past ${maxPages} pages`);
			cursor = page.cursor;
		}
	}

	/** `repo`'s records in `collection`, downloaded whole and checked as the syncer's full download checks them. */
	private async listRepo(space: string, repo: string, collection: string): Promise<SpaceRecord[]> {
		const { credentials, logger } = this.deps;
		let archive: Awaited<ReturnType<typeof downloadRepo>>;

		try {
			archive = await credentials.readVerified(repo, ({ pds }, kemKey) =>
				downloadRepo({ credentials, logger, space, repo, pds, kemKey })
			);
		} catch (error) {
			if (!isRepoUnavailable(error)) throw error;
			logger.info('leaving out a writer whose host will not serve its repo', { err: error, space });

			return [];
		}

		return archive.records.flatMap((record) => {
			if (record.collection !== collection) return [];

			if (record.value === null) {
				logger.warn(`leaving out a space record ${TOO_DEEP}`, { space, collection });

				return [];
			}

			return [
				{
					repo,
					uri: spaceRecordUri(space, repo, collection, record.rkey),
					cid: record.cid.toString(),
					value: currentSpaceUris(record.value)
				}
			];
		});
	}
}

/**
 * Reads each space from its authority: the root's spaces with `root`, the root's credential, and any other, a group's,
 * with `groups`, through the group's shared session.
 */
export function byAuthority(rootDid: string, root: SpaceReads, groups: SpaceReads): SpaceReads {
	const reader = (space: string) => (parseSpaceUri(space)?.authority === rootDid ? root : groups);

	return { list: (input) => reader(input.space).list(input), get: (input) => reader(input.space).get(input) };
}
