import { fetchResponseMaxSizeChecker } from '@atproto-labs/fetch';
import { ComAtprotoSpaceDefs } from '@atproto/api';
import { decode } from '@atproto/lex-cbor';
import { type Cid, cidForCbor, isPlainObject } from '@atproto/lex-data';
import { type JsonObject, lexToJson } from '@atproto/lex-json';
import { isDidString } from '@atproto/oauth-scopes';
import {
	COMMIT_MAC_PROFILE,
	MAX_RECORD_SIZE,
	parseRecordPath,
	type RecordPathParts,
	RepoCommit,
	type SpaceCommit,
	SpaceRepoVerificationError,
	verifyCommit
} from '@atproto/space';
import { readStar } from '@atproto/star';
import { isSpaceRefString } from '@atproto/syntax';
import type { SpaceCredentialManager } from '../atproto/credentials';
import { isTooDeep } from '../atproto/lexicons';
import type { Logger } from '../logger';

/** Whether `value` is a `com.atproto.space.defs#commit` in its lex form, as a commit is checked against its MAC. */
export const isSpaceCommit = (value: unknown): value is SpaceCommit =>
	ComAtprotoSpaceDefs.validateCommit(value).success;

/** What a repo archive's metadata names its profile with. */
const REPO_STAR_TYPE = 'atproto-space-repo';

/** The frame limits @atproto/space reads a repo archive with (its REPO_STAR_LIMITS, which it doesn't export). */
const LIMITS = { maxMetaLength: 64 * 1024, maxKeyLength: 4 * 1024, maxValueLength: MAX_RECORD_SIZE };

/** A record from a repo archive: its value as JSON, or null when it's nested deeper than validateRecord reads. */
export type ArchivedRecord = RecordPathParts & { cid: Cid; value: JsonObject | null };

/**
 * The most of a repo export (`getRepo`) one download reads, in bytes. Every record in it is held in memory until the
 * download is applied, and a hostile repo host could send one that never ends. The largest repo is the root's in the
 * audit space, which gains an entry for every audited action and never shrinks. On production before launch its 60
 * entries came to 40,548 bytes, 676 a piece, so this holds about 397,000 of them: a year at 1,000 audited actions a
 * day. A single entry can reach about 820 KiB under the lexicon's limits (100 changes of two 4,000-byte values, and a
 * 10,000-byte reason), and any record is at most 1 MiB (@atproto/space's MAX_RECORD_SIZE), so a repo of rare large
 * entries still fits a few hundred. Members' repos in shared spaces hold a few KiB each. A repo past it fails and
 * waits for its retry like any other, and the system page shows it.
 */
const REPO_EXPORT_MAX_BYTES = 256 * 1024 * 1024;

/** What the response cap @atproto-labs/fetch applies (serviceApiFetch's too) fails a body past it with. */
const TOO_LARGE = 'Response too large';

/** The space and repo a commit has to name, typed as @atproto/space checks them. */
export function commitScope(space: string, repo: string) {
	if (!isSpaceRefString(space) || !isDidString(repo)) throw new Error(`Not a space and a repo DID: ${space} ${repo}`);

	return { space, repo };
}

/**
 * Downloads `repo`'s records in `space` from its repo host (`pds`) and checks them against the MAC keyed to its KEM
 * key: the syncer's full download, and the space reader's every read of a writer's records. `maxBytes` is
 * REPO_EXPORT_MAX_BYTES unless a test needs it small.
 */
export async function downloadRepo(input: {
	credentials: SpaceCredentialManager;
	logger: Logger;
	space: string;
	repo: string;
	pds: string;
	kemKey: string;
	maxBytes?: number;
}) {
	const { space, repo, logger } = input;
	const maxBytes = input.maxBytes ?? REPO_EXPORT_MAX_BYTES;

	const { response, mac } = await input.credentials.macRequest({
		space,
		service: input.pds,
		audience: repo,
		nsid: 'com.atproto.space.getRepo',
		params: { space, repo },
		mac: { profile: COMMIT_MAC_PROFILE, kemKey: input.kemKey }
	});

	try {
		// Capped the way serviceApiFetch caps an answer read whole, at what a repo export can reach.
		const { body } = fetchResponseMaxSizeChecker(response, maxBytes);

		if (!body) throw new Error('Empty repo response');

		// A STAR archive: the commit, checked against its MAC, then every record, which must fold into its data.
		return await readRepoArchive(body, { ...commitScope(space, repo), ...mac });
	} catch (error) {
		if (error instanceof Error && error.message === TOO_LARGE) {
			logger.warn('repo export ran past the size cap; giving up on it', { space, repoDid: repo, maxBytes });
		}

		throw error;
	}
}

/**
 * Reads a `getRepo` archive as @atproto/space's verifyRepoStarFull does: the commit checked against its MAC, then
 * every record, which must fold into the commit's data. The difference is a record nested too deep to read. The
 * CBOR decoder and lexToJson recurse, so one a few thousand levels deep overflows the stack, and verifyRepoStarFull
 * fails the whole repo for it. Here it comes back with a null value instead, and still counts toward the commit's
 * data, since its CID is the hash of its bytes, which needs no decoding.
 */
export async function readRepoArchive(
	body: AsyncIterable<Uint8Array>,
	params: Parameters<typeof verifyCommit>[1]
): Promise<{ commit: SpaceCommit; records: ArchivedRecord[]; state: RepoCommit }> {
	const archive = await readStar(body, LIMITS);

	try {
		const { $type, ...commit } = archive.meta;

		if ($type !== REPO_STAR_TYPE || !isSpaceCommit(commit)) {
			throw new SpaceRepoVerificationError(`invalid ${REPO_STAR_TYPE} metadata`);
		}

		verifyCommit(commit, params);

		const records: ArchivedRecord[] = [];
		const decoder = new TextDecoder();
		let previous: Uint8Array | undefined;

		for await (const { key, value } of archive.pairs) {
			const path = decoder.decode(key);
			const { collection, rkey } = parseRecordPath(path);

			if (previous && Buffer.compare(key, previous) <= 0) {
				throw new SpaceRepoVerificationError(`records out of order at ${path}`);
			}

			previous = key;
			records.push({ collection, rkey, cid: await cidForCbor(value), value: readValue(value, path) });
		}

		const state = RepoCommit.fromRecords(records);

		if (!state.matches(commit)) throw new SpaceRepoVerificationError('records do not match the commit data');

		return { commit, records, state };
	} finally {
		await archive[Symbol.asyncDispose]();
	}
}

/** A record's DRISL bytes as JSON, or null when it's nested deeper than validateRecord reads. */
function readValue(bytes: Uint8Array, path: string): JsonObject | null {
	try {
		const value = decode(bytes);

		if (!isPlainObject(value)) throw new SpaceRepoVerificationError(`invalid record at ${path}`);

		// SAFETY: lexToJson only rewrites the CIDs and bytes inside a map, so a map always comes back as a JSON object.
		const json = lexToJson(value) as JsonObject;

		return isTooDeep(json) ? null : json;
	} catch (cause) {
		// The decoder reports malformed bytes with a plain Error, so a RangeError is the stack running out.
		if (cause instanceof RangeError) return null;

		if (cause instanceof SpaceRepoVerificationError) throw cause;
		throw new SpaceRepoVerificationError(`invalid record cbor at ${path}`, { cause });
	}
}
