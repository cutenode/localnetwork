import { SpaceMacError } from '@atproto/space';
import * as fc from 'fast-check';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { SpaceCredentialManager, XrpcResponseError } from '../atproto/credentials';
import { RecordValidationError } from '../atproto/lexicons';
import { bookingSpace, spaceUri, writtenAs } from '../atproto/spaces';
import { type Logger, silentLogger } from '../logger';
import { remoteObject } from '../testing/remote-bodies';
import { FakeSpaceHost } from '../testing/space-host';
import { writtenLog } from '../testing/written-log';
import { byAuthority, SpaceNotFoundError, SpaceReader, SpaceUnavailableError } from './space-reader';

const SPACE = bookingSpace('did:plc:root', 'gig');

const DJ = 'did:plc:dj';

const LEE = 'did:plc:lee';

const NOTE = 'computer.localnetwork.test.note';

const OTHER = 'computer.localnetwork.test.other';

const note = (text: string) => ({ $type: NOTE, text });

const reading = (host: FakeSpaceHost, options: { logger?: Logger; maxPages?: number } = {}) => {
	const logger = options.logger ?? silentLogger;

	const credentials = new SpaceCredentialManager({
		source: async () => ({ getDelegationToken: async () => 'delegation-token' }),
		identity: host.identity,
		logger
	});

	return new SpaceReader({ credentials, identity: host.identity, logger, maxPages: options.maxPages });
};

/** The error a read that should fail failed with. */
const rejection = (read: Promise<unknown>): Promise<Error> =>
	read.then(
		() => {
			throw new Error('the read resolved');
		},
		(cause: unknown) => (cause instanceof Error ? cause : new Error(`the read failed with ${String(cause)}`))
	);

/** The error underneath the SpaceUnavailableError a read should fail with. */
async function unavailable(read: Promise<unknown>): Promise<Error> {
	const error = await rejection(read);

	if (!(error instanceof SpaceUnavailableError)) throw error;
	expect(error).toMatchObject({ space: SPACE, status: 503 });

	if (!(error.cause instanceof Error)) throw new Error(`the read failed with ${String(error.cause)}`);

	return error.cause;
}

describe('SpaceReader', () => {
	let host: FakeSpaceHost;
	let reader: SpaceReader;

	beforeEach(async () => {
		host = await FakeSpaceHost.create(SPACE);
		reader = reading(host);
	});

	/** The space's records in `collection`, as each writer and key with its text. */
	const listed = async (collection = NOTE) =>
		(await reader.list({ space: SPACE, collection }))
			.toSorted((a, b) => a.uri.localeCompare(b.uri))
			.map((record) => [record.repo, record.uri.split('/').at(-1), record.value.text]);

	describe('list', () => {
		it("returns every writer's records in the asked collection and nothing else", async () => {
			await host.put(DJ, NOTE, 'a', note('one'));
			await host.put(DJ, NOTE, 'b', note('two'));
			await host.put(DJ, OTHER, 'c', note('elsewhere'));
			await host.put(LEE, NOTE, 'd', note('three'));
			await host.put(LEE, OTHER, 'e', note('elsewhere'));

			expect(await listed()).toEqual([
				[DJ, 'a', 'one'],
				[DJ, 'b', 'two'],
				[LEE, 'd', 'three']
			]);

			const [first] = await reader.list({ space: SPACE, collection: OTHER });
			expect(first).toEqual({
				repo: DJ,
				uri: `${SPACE}/${DJ}/${OTHER}/c`,
				cid: expect.stringMatching(/^bafy/),
				value: note('elsewhere')
			});
		});

		it('reads every page of writers, and nothing from a writer taken out of the space', async () => {
			host.repoPageSize = 1;
			await host.put(DJ, NOTE, 'a', note('one'));
			await host.put(LEE, NOTE, 'b', note('two'));
			await host.put('did:plc:gone', NOTE, 'c', note('three'));
			host.removeWriter('did:plc:gone');

			expect(await listed()).toEqual([
				[DJ, 'a', 'one'],
				[LEE, 'b', 'two']
			]);
		});

		it("gives the space URIs in a record as they're written now", async () => {
			await host.put(DJ, NOTE, 'a', { $type: NOTE, about: writtenAs(SPACE)[1] });

			expect(await reader.list({ space: SPACE, collection: NOTE })).toMatchObject([{ value: { about: SPACE } }]);
		});

		it('leaves out a writer whose host will not serve their repo', async () => {
			const { logger, notes } = writtenLog();
			reader = reading(host, { logger });
			await host.put(DJ, NOTE, 'a', note('one'));
			await host.put(LEE, NOTE, 'b', note('two'));
			host.repoErrors.set(LEE, 'RepoDeactivated');

			expect(await listed()).toEqual([[DJ, 'a', 'one']]);
			expect(notes()).toContainEqual(
				expect.objectContaining({ level: 'info', message: 'leaving out a writer whose host will not serve its repo' })
			);
		});

		it.each([32, 4_000])('leaves out a record nested in %i arrays, with a warning', async (levels) => {
			const { logger, notes } = writtenLog();
			reader = reading(host, { logger });
			await host.put(DJ, NOTE, 'a', note('one'));
			// Written as DRISL by hand, since the encoder overflows its stack on a record this deep: { deep: [[...0...]] }.
			await host.putEncoded(
				DJ,
				NOTE,
				'b',
				Uint8Array.of(0xa1, 0x64, ...Buffer.from('deep'), ...Array<number>(levels).fill(0x81), 0x00)
			);

			expect(await listed()).toEqual([[DJ, 'a', 'one']]);
			expect(notes()).toContainEqual(
				expect.objectContaining({
					level: 'warn',
					message: 'leaving out a space record nested deeper than 32 levels',
					space: SPACE,
					collection: NOTE
				})
			);
		});

		it("refuses a writer's records whose MAC does not verify, after once refreshing the KEM key", async () => {
			await host.put(DJ, NOTE, 'a', note('one'));
			host.forgeMacs = true;

			expect(await unavailable(reader.list({ space: SPACE, collection: NOTE }))).toBeInstanceOf(SpaceMacError);
			expect(host.identity.refreshed).toEqual([DJ]);
		});

		it("reads a writer's records again with their new KEM key once it rotates", async () => {
			await host.put(DJ, NOTE, 'a', note('one'));
			await host.rotateKemKey(DJ);

			expect(await listed()).toEqual([[DJ, 'a', 'one']]);
		});

		it('throws the unavailable error, never a short list, when any host is down or refuses', async () => {
			await host.put(DJ, NOTE, 'a', note('one'));
			await host.put(LEE, NOTE, 'b', note('two'));

			host.repoErrors.set(LEE, 'InternalServerError');
			expect(await unavailable(reader.list({ space: SPACE, collection: NOTE }))).toMatchObject({
				error: 'InternalServerError',
				nsid: 'com.atproto.space.getRepo'
			});

			host.repoErrors.clear();
			host.overrides.set('com.atproto.space.listWriters', () => Response.json({}, { status: 503 }));
			expect(await unavailable(reader.list({ space: SPACE, collection: NOTE }))).toMatchObject({
				error: 'UpstreamFailure',
				nsid: 'com.atproto.space.listWriters'
			});

			// A reader with no credential yet, so it asks the authority for one.
			reader = reading(host);
			host.overrides.clear();
			host.credentialError = 'InvalidDelegationToken';
			expect(await unavailable(reader.list({ space: SPACE, collection: NOTE }))).toMatchObject({
				error: 'InvalidDelegationToken'
			});
		});

		it("throws not found when the authority says the space is gone, and unavailable when only a writer's host does", async () => {
			const listWriters = (error: string) =>
				host.overrides.set('com.atproto.space.listWriters', () => Response.json({ error }, { status: 400 }));

			const read = () => rejection(reader.list({ space: SPACE, collection: NOTE }));
			await host.put(DJ, NOTE, 'a', note('one'));

			listWriters('SpaceNotFound');
			expect(await read()).toMatchObject({ name: 'SpaceNotFoundError', space: SPACE, status: 404, deleted: false });

			listWriters('SpaceDeleted');
			expect(await read()).toMatchObject({ name: 'SpaceNotFoundError', status: 404, deleted: true });

			host.overrides.clear();
			host.repoErrors.set(DJ, 'SpaceDeleted');
			expect(await unavailable(reader.list({ space: SPACE, collection: NOTE }))).toMatchObject({
				error: 'SpaceDeleted',
				nsid: 'com.atproto.space.getRepo'
			});
		});

		it('throws the unavailable error when the host cannot be reached, and logs the space and collection', async () => {
			const { logger, notes } = writtenLog();
			reader = reading(host, { logger });
			await host.put(DJ, NOTE, 'a', note('one'));
			vi.spyOn(host, 'fetch').mockRejectedValue(new TypeError('fetch failed'));

			expect(await unavailable(reader.list({ space: SPACE, collection: NOTE }))).toMatchObject({
				message: 'fetch failed'
			});
			expect(notes()).toContainEqual(
				expect.objectContaining({ level: 'warn', message: 'could not read a space', space: SPACE, collection: NOTE })
			);
		});

		it('throws the unavailable error when the writer list runs past its page limit', async () => {
			reader = reading(host, { maxPages: 2 });
			host.repoPageSize = 1;

			for (const did of [DJ, LEE, 'did:plc:third']) await host.put(did, NOTE, 'a', note('one'));

			expect(await unavailable(reader.list({ space: SPACE, collection: NOTE }))).toMatchObject({
				message: 'The writer list ran past 2 pages'
			});
		});

		it('refuses a space URI that is not one', async () => {
			await expect(reader.list({ space: 'at://did:plc:root/app.bsky.feed.post/1', collection: NOTE })).rejects.toThrow(
				'Not a space URI: at://did:plc:root/app.bsky.feed.post/1'
			);
		});
	});

	describe('get', () => {
		it('reads a record checked against its MAC, and null for one that is not there', async () => {
			await host.put(DJ, NOTE, 'a', note('hi'));
			const record = { space: SPACE, repo: DJ, collection: NOTE };

			await expect(reader.get({ ...record, rkey: 'a' })).resolves.toMatchObject({
				uri: `${SPACE}/${DJ}/${NOTE}/a`,
				value: note('hi')
			});
			await expect(reader.get({ ...record, rkey: 'b' })).resolves.toBeNull();
		});

		it("reads a record from the alpha with its space URIs as they're written now", async () => {
			await host.put(DJ, NOTE, 'a', { $type: NOTE, about: writtenAs(SPACE)[1] });

			await expect(reader.get({ space: SPACE, repo: DJ, collection: NOTE, rkey: 'a' })).resolves.toMatchObject({
				value: { $type: NOTE, about: SPACE }
			});
		});

		it('refuses a record nested deeper than 32 levels as invalid', async () => {
			// The record is the first level, so 32 nested arrays in a field make 33.
			const extra = JSON.parse(`${'['.repeat(32)}0${']'.repeat(32)}`);
			await host.put(DJ, NOTE, 'a', { $type: NOTE, extra });

			await expect(reader.get({ space: SPACE, repo: DJ, collection: NOTE, rkey: 'a' })).rejects.toThrow(
				new RecordValidationError(NOTE, 'nested deeper than 32 levels')
			);
		});

		it('refuses a record whose MAC does not verify, after once refreshing the KEM key', async () => {
			await host.put(DJ, NOTE, 'a', note('hi'));
			host.forgeMacs = true;

			expect(await unavailable(reader.get({ space: SPACE, repo: DJ, collection: NOTE, rkey: 'a' }))).toMatchObject({
				message: 'MAC does not match'
			});
			expect(host.identity.refreshed).toEqual([DJ]);
		});

		it("logs why a MAC didn't verify, without the repo or the record it was read from", async () => {
			const notes: unknown[] = [];
			reader = reading(host, {
				logger: { ...silentLogger, info: (message, fields) => notes.push({ message, ...fields }) }
			});
			await host.put(DJ, NOTE, 'a', note('hi'));
			host.forgeMacs = true;

			await unavailable(reader.get({ space: SPACE, repo: DJ, collection: NOTE, rkey: 'a' }));
			expect(notes).toEqual([
				{ message: 'space MAC did not verify; retrying with a refreshed KEM key', reason: 'MAC does not match' }
			]);
		});

		it('throws not found for a record in a space whose authority says it was deleted', async () => {
			await host.put(DJ, NOTE, 'a', note('hi'));
			host.credentialError = 'SpaceDeleted';

			const error = await rejection(reader.get({ space: SPACE, repo: DJ, collection: NOTE, rkey: 'a' }));

			expect(error).toBeInstanceOf(SpaceNotFoundError);
			expect(error).toMatchObject({ status: 404, deleted: true, message: 'This space was deleted.' });
		});

		it('throws the unavailable error when the host cannot be reached', async () => {
			await host.put(DJ, NOTE, 'a', note('hi'));
			vi.spyOn(host, 'fetch').mockRejectedValue(new TypeError('fetch failed'));

			expect(await unavailable(reader.get({ space: SPACE, repo: DJ, collection: NOTE, rkey: 'a' }))).toMatchObject({
				message: 'fetch failed'
			});
		});

		it('refuses an answer it cannot read as an InvalidResponse from getRecord', async () => {
			const nsid = 'com.atproto.space.getRecord';
			const invalid = { status: 502, error: 'InvalidResponse', nsid };
			const read = () => unavailable(reader.get({ space: SPACE, repo: DJ, collection: NOTE, rkey: 'a' }));
			await host.put(DJ, NOTE, 'a', note('hi'));

			host.overrides.set(nsid, () => new Response('not json'));
			expect(await read()).toMatchObject(invalid);

			host.overrides.set(nsid, () => Response.json({ uri: 'at://x' }));
			expect(await read()).toMatchObject(invalid);

			// A well-formed record, but another one than was asked for.
			const other = {
				uri: `${SPACE}/${DJ}/${NOTE}/b`,
				cid: 'bafyreie5737gdxlw5i64vzichcalba3z2v5n6icifvx5xytvske7mr3hpm',
				value: note('hi')
			};

			host.overrides.set(nsid, () => Response.json(other));
			expect(await read()).toMatchObject({
				...invalid,
				message: expect.stringContaining('record is not the one requested')
			});
		});

		it('refuses a record URI that is not one', async () => {
			await expect(reader.get({ space: SPACE, repo: 'not a did', collection: NOTE, rkey: 'a' })).rejects.toThrow(
				'Not a space record URI'
			);
		});
	});
});

describe('SpaceReader, given any getRecord answer from a space host', () => {
	let host: FakeSpaceHost;

	beforeAll(async () => {
		host = await FakeSpaceHost.create(SPACE);
		await host.put(DJ, NOTE, 'a', note('hi'));
	});

	beforeEach(() => host.overrides.clear());

	/** Statuses whose answers have no body. */
	const BODILESS = new Set([204, 205, 304]);

	/** How a host can answer: any status, mostly 200, with any content type. */
	const answer = fc.record({
		status: fc.oneof(
			{ arbitrary: fc.constant(200), weight: 3 },
			{ arbitrary: fc.integer({ min: 200, max: 599 }), weight: 1 }
		),
		type: fc.constantFrom('application/json', 'text/html', 'application/octet-stream')
	});

	/** Whether `cause` is an error the reader throws for an answer it won't take, underneath SpaceUnavailableError. */
	const isRefusal = (cause: unknown) =>
		cause instanceof RecordValidationError ||
		(cause instanceof SpaceUnavailableError &&
			(cause.cause instanceof XrpcResponseError || cause.cause instanceof SpaceMacError));

	it("reads a record, or rejects with the reader's own errors, for any answer", async () => {
		await fc.assert(
			fc.asyncProperty(
				answer,
				remoteObject({
					uri: fc.string(),
					cid: fc.string(),
					value: fc.oneof(fc.jsonValue(), fc.dictionary(fc.string(), fc.jsonValue()))
				}),
				async ({ status, type }, text) => {
					host.overrides.set(
						'com.atproto.space.getRecord',
						() => new Response(BODILESS.has(status) ? null : text, { status, headers: { 'content-type': type } })
					);

					let kept: boolean;

					try {
						// Without a MAC from the host, no answer here is a record.
						kept = (await reading(host).get({ space: SPACE, repo: DJ, collection: NOTE, rkey: 'a' })) === null;
					} catch (error) {
						kept = isRefusal(error);
					}

					expect(kept).toBe(true);
				}
			),
			{ numRuns: 50 }
		);
	});
});

describe('byAuthority', () => {
	it("reads the root's spaces with the root's reader and any other with the groups' reader", async () => {
		const group = spaceUri('did:plc:group', 'computer.localnetwork.space.party', 'self');
		const rootHost = await FakeSpaceHost.create(SPACE);
		const groupHost = await FakeSpaceHost.create(group);
		await rootHost.put(DJ, NOTE, 'a', note('root'));
		await groupHost.put(DJ, NOTE, 'a', note('group'));

		const reader = byAuthority('did:plc:root', reading(rootHost), reading(groupHost));
		const text = async (space: string) => (await reader.get({ space, repo: DJ, collection: NOTE, rkey: 'a' }))?.value;

		expect(await text(SPACE)).toEqual(note('root'));
		expect(await text(group)).toEqual(note('group'));
		expect((await reader.list({ space: group, collection: NOTE })).map(({ value }) => value)).toEqual([note('group')]);
	});
});
