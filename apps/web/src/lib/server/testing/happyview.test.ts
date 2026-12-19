import type { JsonValue } from '@atproto/lex-json';
import { parseLexiconDoc } from '@atproto/lexicon';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import type { JsonRecord } from '../atproto/repo-client';
import { FakeHappyView } from './happyview';

/** The lexicons of the TypeScript scripts in happyview-fixtures/test/fake/. */
const typedProbe = parseLexiconDoc({
	lexicon: 1,
	id: 'test.fake.typedProbe',
	defs: {
		main: {
			type: 'query',
			parameters: {
				type: 'params',
				properties: {
					mode: { type: 'string' },
					limit: { type: 'integer' },
					size: { type: 'integer', default: 10 },
					flag: { type: 'boolean' },
					tags: { type: 'array', items: { type: 'string' }, maxLength: 2 },
					q: { type: 'string' }
				}
			}
		}
	}
});

const typed = parseLexiconDoc({
	lexicon: 1,
	id: 'test.fake.typed',
	defs: { main: { type: 'record', key: 'any', record: { type: 'object', properties: {} } } }
});

async function call(hv: FakeHappyView, query: string, nsid = 'test.fake.typedProbe') {
	const response = await hv.fetch(`http://happyview.test/xrpc/${nsid}?${query}`);
	// SAFETY: the probe script and the fake's own errors always answer with JSON.
	const body = (await response.json()) as Record<string, JsonValue>;

	return { status: response.status, body };
}

const write = (hv: FakeHappyView, rkey: string, record: JsonRecord | null, collection = 'test.fake.typed') =>
	hv.ingest({ did: 'did:plc:root', collection, rkey, cid: 'bafy', record });

describe('FakeHappyView', () => {
	it('parses, coerces and checks params against the lexicon like HappyView', async () => {
		const hv = typedFake();

		expect((await call(hv, 'limit=7&flag=1&tags=a&q=a+b%20c%2B')).body).toMatchObject({
			input: { limit: 7, size: 10, flag: true, tags: ['a'], q: 'a b c+' }
		});
		expect((await call(hv, 'size=3&flag=false&tags=a&tags=b&bare')).body).toMatchObject({
			input: { size: 3, flag: false, tags: ['a', 'b'], bare: '' }
		});

		for (const [query, message] of [
			['limit=x', 'limit must be an integer'],
			['flag=maybe', 'flag must be a boolean'],
			['tags=a&tags=b&tags=c', 'tags must not have more than 2 elements'],
			['q=a&q=b', 'q must be a string']
		])
			expect(await call(hv, query)).toEqual({ status: 400, body: { error: 'InvalidRequest', message } });
	});

	it('serves only a query it has the script and the lexicon for', async () => {
		expect((await call(typedFake(), '', 'test.fake.typed')).status).toBe(404);
		expect((await call(new FakeHappyView('did:plc:root'), 'mode=nothing')).status).toBe(404);
	});

	it('runs a TypeScript query with the script variables in ctx, and rows as HappyView gives them to TypeScript', async () => {
		const space = 'at://did:plc:userinput/app.userinput.space/3kspace';
		const hv = new FakeHappyView('did:plc:root', { userinputSpace: space, lexicons: [typedProbe, typed] });

		expect(await call(hv, 'mode=probe')).toEqual({
			status: 200,
			body: {
				input: { mode: 'probe', size: 10 },
				ctx: {
					trigger: 'xrpc.query:test.fake.typedProbe',
					has_pds_auth: false,
					env: { ROOT_DID: 'did:plc:root', USERINPUT_SPACE: space },
					method: 'test.fake.typedProbe'
				},
				// Every column, null where sqlx can't read it (numeric) as well as for a NULL.
				rows: [{ one: 1, half: 1.5, numeric: null, none: null, text: 'hi', yes: true }],
				time: ['2025-09-13T15:04:05.000Z', 1757775845000, null],
				tid: 1757775845000,
				created: true
			}
		});
		expect((await call(typedFake(), 'mode=probe')).body).toMatchObject({
			ctx: { env: { ROOT_DID: 'did:plc:root' } }
		});
	});

	it('answers a throw as a runtime error and nothing as null', async () => {
		const hv = typedFake();

		expect(await call(hv, 'mode=fail')).toEqual({
			status: 500,
			body: { error: 'script_error', errorType: 'runtime', message: 'broken', method: 'test.fake.typedProbe' }
		});
		expect(await call(hv, 'mode=nothing')).toEqual({ status: 200, body: null });
	});

	it('stores what a TypeScript record script lets through, keeping the record when it throws', async () => {
		const hv = typedFake();

		for (const rkey of ['plain', 'skip', 'null', 'replace', 'fail', 'keep', 'other'])
			await write(hv, rkey, { value: rkey });
		await write(hv, 'keep', null);
		await write(hv, 'replace', null);

		expect((await call(hv, 'mode=stored')).body).toEqual([
			{ rkey: 'fail', record: '{"value":"fail"}' },
			{ rkey: 'keep', record: '{"value":"keep"}' },
			// Anything but nothing or an object keeps the record as it came, and the script's change to its copy is lost.
			{ rkey: 'other', record: '{"value":"other"}' },
			{ rkey: 'plain', record: '{"value":"plain"}' }
		]);
		expect(hv.failures).toEqual(['record.index:test.fake.typed runtime: broken']);
		expect(hv.logs).toEqual([
			...['plain', 'skip', 'null', 'replace', 'fail', 'keep', 'other'].map((rkey) => `create ${rkey}`),
			'delete keep',
			'delete replace'
		]);
	});

	it("takes records with keys named like Object's methods", async () => {
		const hv = typedFake();
		const value = { toString: 'x', valueOf: 'y' };
		await write(hv, 'replace', { value });

		expect((await call(hv, 'mode=stored')).body).toEqual([
			{ rkey: 'replace', record: JSON.stringify({ replaced: value }) }
		]);
	});

	it('forgets its records, logs and failures when reset, and takes the same ones again', async () => {
		const hv = typedFake();
		await write(hv, 'plain', { value: 'plain' });
		await write(hv, 'fail', { value: 'fail' });
		expect([hv.logs, hv.failures].map((lines) => lines.length)).not.toContain(0);

		await hv.reset();
		expect((await call(hv, 'mode=stored')).body).toEqual([]);
		expect([hv.logs, hv.failures]).toEqual([[], []]);

		await write(hv, 'plain', { value: 'again' });
		expect((await call(hv, 'mode=stored')).body).toEqual([{ rkey: 'plain', record: '{"value":"again"}' }]);
		expect(hv.logs).toEqual(['create plain']);
	});

	it('tells a record script whether a write updates a record it kept or creates one', async () => {
		const hv = typedFake();

		// `skip` is never kept, and `keep` stays through a delete its script skips.
		for (const [rkey, record] of [
			['plain', { value: 'a' }],
			['plain', { value: 'b' }],
			['plain', null],
			['plain', { value: 'c' }],
			['skip', { value: 'a' }],
			['skip', { value: 'b' }],
			['keep', { value: 'a' }],
			['keep', null],
			['keep', { value: 'b' }]
		] as const)
			await write(hv, rkey, record);

		expect(hv.logs).toEqual([
			'create plain',
			'update plain',
			'delete plain',
			'create plain',
			'create skip',
			'create skip',
			'create keep',
			'delete keep',
			'update keep'
		]);
	});

	it('ingests only the records of a collection it has the record script and the lexicon for', async () => {
		const hv = typedFake();
		await write(hv, 'other', { value: 'untracked' }, 'test.fake.other');
		await write(hv, 'plain', { value: 'plain' });

		const none = new FakeHappyView('did:plc:root');
		await write(none, 'plain', { value: 'plain' });

		expect((await call(hv, 'mode=stored')).body).toEqual([{ rkey: 'plain', record: '{"value":"plain"}' }]);
		expect(none.logs).toEqual([]);
	});

	it('gives a TypeScript record script the event with a null record for a delete, and the context', async () => {
		const hv = typedFake();
		const context = { trigger: 'record.index:test.fake.typed', caller_did: 'did:plc:root', has_pds_auth: false };
		const event = { action: 'create', uri: 'at://did:plc:root/test.fake.typed/context', did: 'did:plc:root' };
		await write(hv, 'context', { value: 'x' });
		await write(hv, 'replace', { value: 'y' });

		expect((await call(hv, 'mode=stored')).body).toEqual([
			{
				rkey: 'context',
				record: JSON.stringify({
					input: { ...event, collection: 'test.fake.typed', rkey: 'context', record: { value: 'x' } },
					ctx: { ...context, collection: 'test.fake.typed', env: { ROOT_DID: 'did:plc:root' } }
				})
			},
			{ rkey: 'replace', record: '{"replaced":"y"}' }
		]);
		await write(hv, 'context', null);
		expect((await call(hv, 'mode=stored')).body).toEqual([{ rkey: 'replace', record: '{"replaced":"y"}' }]);
		expect(JSON.parse(hv.logs.at(-1) ?? '')).toEqual({
			...event,
			action: 'delete',
			collection: 'test.fake.typed',
			rkey: 'context',
			record: null
		});
	});

	it('reads records through the TypeScript happyview.db, skipping a step given nothing', async () => {
		const hv = typedFake();

		await hv.seed([
			{ did: 'did:plc:root', collection: 'test.fake.typed', rkey: 'a', cid: 'bafy', record: { n: 1 } },
			{ did: 'did:plc:root', collection: 'test.fake.typed', rkey: 'b', cid: 'bafy', record: { n: 2 } },
			{ did: 'did:plc:other', collection: 'test.fake.typed', rkey: 'c', cid: 'bafy', record: { n: 3 } }
		]);

		const { body } = await call(hv, 'mode=db');

		const envelope = (did: string, rkey: string, n: number) => ({
			uri: `at://${did}/test.fake.typed/${rkey}`,
			did,
			collection: 'test.fake.typed',
			rkey,
			cid: 'bafy',
			indexed_at: expect.any(String),
			record: { n }
		});

		expect(body).toEqual({
			page: {
				records: [envelope('did:plc:root', 'a', 1), envelope('did:plc:root', 'b', 2)],
				cursor: expect.any(String)
			},
			count: 2,
			first: envelope('did:plc:other', 'c', 3),
			got: envelope('did:plc:root', 'b', 2),
			missing: null,
			backend: 'postgres'
		});
		expect(await call(hv, 'mode=badop')).toMatchObject({
			status: 500,
			body: { message: "BAD_INPUT: invalid filter op '~'" }
		});
	});

	it("reads records through happyview.db's chains: filters, sorts, pages, counts and first", async () => {
		const hv = typedFake();

		const seeded = (did: string, rkey: string, record: JsonRecord) => ({
			did,
			collection: 'test.fake.typed',
			rkey,
			cid: 'bafy',
			record
		});

		await hv.seed([
			seeded('did:plc:root', 'a', { n: 1, kind: 'odd', tags: ['a'], meta: { on: true } }),
			seeded('did:plc:root', 'b', { n: 2, kind: 'even', tags: ['b'] }),
			seeded('did:plc:root', 'c', { n: '2', kind: 'text' }),
			seeded('did:plc:other', 'd', { n: 3, kind: 'Odd', tags: ['b', 'c'] })
		]);

		const { body } = await call(hv, 'mode=chains');
		const page = z.object({ records: z.array(z.object({ rkey: z.string() })) });
		const pages = z.object({ first: page, rest: page, all: page }).parse(body);
		const rkeys = ({ records }: z.infer<typeof page>) => records.map(({ rkey }) => rkey);

		expect(body).toMatchObject({
			first: { cursor: expect.any(String) },
			count: 4,
			strings: 1,
			numbers: 2,
			nested: 2,
			deep: 1,
			unlike: 3,
			insensitive: 2,
			theirs: 1,
			top: { uri: 'at://did:plc:root/test.fake.typed/c', did: 'did:plc:root', rkey: 'c', record: { n: '2' } },
			none: null
		});
		// Sorting compares jsonb values, descending unless asked otherwise, where a string comes before any number. A full
		// page carries a cursor, as HappyView's does.
		expect([rkeys(pages.first), rkeys(pages.rest)]).toEqual([['d', 'b', 'a'], ['c']]);
		expect(body.rest).not.toHaveProperty('cursor');
		expect(rkeys(pages.all)).toHaveLength(4);
		// A page that's exactly full still has a cursor, to an empty page.
		expect(body).toMatchObject({ full: { cursor: expect.any(String) }, after: { records: [] } });
		expect(body.after).not.toHaveProperty('cursor');
	});

	it("keeps the record store's rules and HappyView's parameter types for TypeScript's raw SQL", async () => {
		const hv = typedFake();

		expect(await call(hv, 'mode=internal')).toMatchObject({
			status: 500,
			body: { message: "raw SQL cannot reference the protected internal HappyView table 'happyview_records_v2'" }
		});
		expect(await call(hv, 'mode=object')).toMatchObject({
			status: 500,
			body: { message: 'params must be an array' }
		});
		expect(await call(hv, 'mode=nested')).toMatchObject({
			status: 500,
			body: { message: 'unsupported parameter type: ["a"]' }
		});

		const raw = (q: string) => call(hv, `mode=sql&q=${encodeURIComponent(q)}`);

		expect(await raw('SELECT count(*) AS n FROM happyview_backfill_jobs')).toMatchObject({
			status: 500,
			body: { message: "raw SQL cannot reference the protected internal HappyView table 'happyview_backfill_jobs'" }
		});
		expect(await raw('SELECT count(*) AS n FROM happyview_records, happyview_lexicons')).toMatchObject({
			status: 500,
			body: { message: 'FORBIDDEN: a query that reads the record views reads no other table' }
		});
		expect(await raw('WITH x AS MATERIALIZED (SELECT uri FROM happyview_records) SELECT uri FROM x')).toMatchObject({
			status: 500,
			body: { message: expect.stringContaining('FORBIDDEN: writes to records of a collection stored outside') }
		});
		expect(await raw(`SELECT uri FROM happyview_records WHERE did = upper($1::text COLLATE "C")`)).toMatchObject({
			status: 500,
			body: { message: expect.stringContaining('FORBIDDEN: writes to records of a collection stored outside') }
		});
		expect(await raw('SELECT ? AS one')).toMatchObject({
			status: 500,
			body: { message: expect.stringContaining('syntax error') }
		});
		expect(await raw('SELECT jsonb_typeof(record::jsonb) AS kind FROM happyview_records')).toMatchObject({
			status: 500,
			body: { message: "raw SQL cannot call the function 'jsonb_typeof'; it is not on the plugin SQL allowlist" }
		});
		// Refused outright, before the allowlist, which it isn't on either.
		expect(await raw("SELECT set_config('role', 'x', true) AS x")).toMatchObject({
			status: 500,
			body: { message: "raw SQL cannot call the function 'set_config'" }
		});
		expect(await raw("SELECT coalesce(lower('A'), 'b') AS allowed")).toEqual({
			status: 200,
			body: [{ allowed: 'a' }]
		});
	});

	it('answers TypeScript HTTP from `web`, and throws for a URL nothing answers', async () => {
		const hv = typedFake();

		expect(await call(hv, 'mode=http')).toMatchObject({
			status: 500,
			body: { message: 'could not connect to https://example.com/a' }
		});
		hv.web = (url) => (url === 'https://example.com/a' ? { status: 200, body: 'hi' } : undefined);
		expect((await call(hv, 'mode=http')).body).toEqual({ status: 200, body: 'hi', headers: {} });
		expect(hv.requests).toEqual(['https://example.com/a', 'https://example.com/a']);
	});

	it('still finds its run after vi.resetModules() loads a TypeScript script and its modules again', async () => {
		const hv = typedFake();
		await write(hv, 'plain', { value: 'plain' });

		vi.resetModules();

		expect(await call(hv, 'mode=stored')).toEqual({
			status: 200,
			body: [{ rkey: 'plain', record: '{"value":"plain"}' }]
		});
	});

	it("re-reads one account's records through the record script in a backfill, and says when it's done", async () => {
		const hv = typedFake();

		const admin = (path: string, body?: { collection: string; did: string }) =>
			hv.fetch(`http://happyview.test${path}`, body && { method: 'POST', body: JSON.stringify(body) });

		expect((await admin('/admin/backfill', { collection: 'test.fake.typed', did: 'did:plc:root' })).status).toBe(404);
		hv.repo = (did, collection) =>
			['plain', 'skip'].map((rkey) => ({ did, collection, rkey, cid: 'bafy', record: { value: rkey } }));

		expect(
			await (await admin('/admin/backfill', { collection: 'test.fake.typed', did: 'did:plc:root' })).json()
		).toEqual({ id: 'job-0', status: 'running' });
		expect(await (await admin('/admin/backfill/status')).json()).toEqual([{ id: 'job-0', status: 'completed' }]);
		expect((await call(hv, 'mode=stored')).body).toEqual([{ rkey: 'plain', record: '{"value":"plain"}' }]);
	});

	it('refuses a backfill naming accounts when it refuses accounts, reading nothing and starting no job', async () => {
		const hv = typedFake();
		hv.refusesAccounts = true;
		hv.repo = (did, collection) => [{ did, collection, rkey: 'plain', cid: 'bafy', record: { value: 'plain' } }];

		const backfill = async (body: { collection: string; dids?: string[]; did?: string }) => {
			const response = await hv.fetch('http://happyview.test/admin/backfill', {
				method: 'POST',
				body: JSON.stringify(body)
			});

			return { status: response.status, body: await response.json() };
		};

		const refused = { status: 400, body: { error: 'test.fake.typed is backfilled as a whole, not per account' } };
		expect(await backfill({ collection: 'test.fake.typed', dids: ['did:plc:root'] })).toEqual(refused);
		expect(await backfill({ collection: 'test.fake.typed', did: 'did:plc:root' })).toEqual(refused);
		expect(await (await hv.fetch('http://happyview.test/admin/backfill/status')).json()).toEqual([]);
		expect((await call(hv, 'mode=stored')).body).toEqual([]);
	});

	it('re-reads a list of accounts, with `did` added to them, as one backfill job', async () => {
		const hv = typedFake();
		hv.repo = (did, collection) => [{ did, collection, rkey: did.slice(-1), cid: 'bafy', record: { value: did } }];

		const backfill = (body: { collection: string; dids: string[]; did?: string }) =>
			hv.fetch('http://happyview.test/admin/backfill', { method: 'POST', body: JSON.stringify(body) });

		const response = await backfill({
			collection: 'test.fake.typed',
			dids: ['did:plc:a', 'did:plc:b'],
			did: 'did:plc:a'
		});

		expect({ status: response.status, body: await response.json() }).toEqual({
			status: 201,
			body: { id: 'job-0', status: 'running' }
		});
		expect((await call(hv, 'mode=stored')).body).toEqual([
			{ rkey: 'a', record: '{"value":"did:plc:a"}' },
			{ rkey: 'b', record: '{"value":"did:plc:b"}' }
		]);
		expect(hv.logs).toEqual(['create a', 'create b']);
		await expect(
			backfill({ collection: 'test.fake.typed', dids: Array.from({ length: 501 }, (_, i) => `did:plc:${i}`) })
		).rejects.toThrow('500');
	});

	it("resolves each HappyView module a script imports to the harness's Node one", async () => {
		const names = [
			'happyview.db',
			'happyview.http',
			'happyview.sql',
			'internal.logging',
			'internal.time',
			'internal.tids'
		];

		const [byName, byPath] = await Promise.all([
			Promise.all(names.map((name) => import(/* @vite-ignore */ name))),
			Promise.all(names.map((name) => import(`./happyview-modules/${name.split('.')[1]}.ts`)))
		]);

		expect(byName).toEqual(byPath);
		byName.forEach((module, i) => expect(module).toBe(byPath[i]));
	});
});

// Helpers

function typedFake(): FakeHappyView {
	return new FakeHappyView('did:plc:root', { lexicons: [typedProbe, typed] });
}
