import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { P256Keypair } from '@atproto/crypto';
import { cidForLex } from '@atproto/lex-cbor';
import { jsonToLex } from '@atproto/lex-json';
import { createSpaceCredential } from '@atproto/space';
import { sql } from 'kysely';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { COLLECTION, DIRECTORY, VERIFICATION } from '#lib/nsid.ts';
import { type App, createApp } from './app';
import { rootSpacePolicies } from './bootstrap';
import { GroupDisconnectedError } from './groups/sessions';
import { loadConfig } from './config';
import { nowIso } from './db';
import { DJ_COLLECTIONS } from './happyview/refresh';
import { type Logger, silentLogger } from './logger';
import { SpaceUnavailableError } from './sync/space-reader';
import { FakeSpaceHost } from './testing/space-host';
import { MEBIBYTE, streamed } from './testing/streamed';
import { writtenLog } from './testing/written-log';
import { FakeHappyView, type Web } from './testing/happyview';
import { liftedLabel, takedownLabel } from './testing/labels';
import { fakeS3 } from './testing/s3';

const ROOT = 'did:plc:rootrootrootrootrootroot';

const NEON = 'did:plc:neonneonneonneonneonneon';

/** Where the app lists the DJs staff list, which every re-read of DJ records starts from. */
const DJ_LISTINGS = `GET /xrpc/${DIRECTORY.listRecords}`;

const NOTE = 'computer.localnetwork.test.note';

const BUGS = `at://${NEON}/app.userinput.space/bugs`;

/** Every collection the app re-reads (refreshTargets), each with the record script a deploy left on HappyView. */
const RECORD_SCRIPTS = [
	...DJ_COLLECTIONS,
	VERIFICATION,
	COLLECTION.listingProfile,
	COLLECTION.listing,
	COLLECTION.performerFormerly,
	COLLECTION.performerUnclaimed,
	COLLECTION.city,
	'app.userinput.space',
	'app.bsky.graph.follow',
	COLLECTION.follow
].map((collection) => ({
	id: `record.index:${collection}`,
	script_type: 'typescript',
	body: `export default function handle() {} // ${collection}`,
	path: `src/lexicons/${collection.replaceAll('.', '/')}.index.ts`,
	shadows_stored: false,
	runnable: true
}));

/** Config without a HappyView API key, so the app leaves HappyView alone. */
const NO_KEY = { HAPPYVIEW_API_KEY: undefined };

const ENV = {
	NODE_ENV: 'test',
	PUBLIC_URL: 'https://localnetwork.test',
	DATABASE_PATH: ':memory:',
	LOG_LEVEL: 'silent',
	ROOT_IDENTIFIER: ROOT,
	ROOT_PASSWORD: 'pw',
	ROOT_SERVICE: 'https://pds.test',
	PLC_URL: 'https://plc.test',
	HAPPYVIEW_URL: 'https://hv.test',
	HAPPYVIEW_API_KEY: 'hv_key',
	GEOCODER: 'none',
	ACTOR_SEARCH: 'none',
	SYNC_POLL_INTERVAL_MS: '1000',
	SYNC_NOTIFY: 'false'
};

type Route = (request: Request, url: URL) => Response | Promise<Response>;

let signingKey: string;

let authorityKey: P256Keypair;

beforeAll(async () => {
	authorityKey = await P256Keypair.create();
	signingKey = authorityKey.did().slice('did:key:'.length);
});

/**
 * Everything the app reaches over `fetch`, in process: a PLC directory putting every account on one PDS, that PDS
 * (the root's sign-in, space credentials, blobs), the moderation labeler (no labels), HappyView's admin API, and
 * HappyView's queries from FakeHappyView.
 * `routes` are keyed `METHOD /path`, for a test to change one; anything without a route is a 404.
 */
function stubNetwork() {
	/** The did:key of each account's KEM key, for the accounts whose DID documents publish one. */
	const kemKeys = new Map<string, string>();
	const seen: { method: string; host: string; path: string; headers: Headers; url: URL }[] = [];
	const happyView = new FakeHappyView(ROOT);

	const routes = new Map<string, Route>([
		[
			'POST /xrpc/com.atproto.server.createSession',
			() => Response.json({ did: ROOT, handle: 'root.test', accessJwt: 'a', refreshJwt: 'r' })
		],
		['GET /xrpc/com.atproto.space.getDelegationToken', () => Response.json({ token: 'delegation' })],
		[
			'POST /xrpc/com.atproto.space.authorizeSpaceSync',
			async (request) => {
				const { space, credentialKey } = await request.json();

				const credential = await createSpaceCredential({
					iss: ROOT,
					sub: space,
					keyId: credentialKey,
					keypair: authorityKey
				});

				return Response.json({ credential });
			}
		],
		['GET /xrpc/com.atproto.label.queryLabels', () => Response.json({ labels: [] })],
		['GET /admin/scripts', () => Response.json(RECORD_SCRIPTS)],
		['GET /admin/scripts/modules', () => Response.json([])],
		['POST /admin/backfill', () => Response.json({ id: 'job', status: 'running' }, { status: 201 })],
		['GET /admin/backfill/status', () => Response.json([{ id: 'job', status: 'completed' }])]
	]);

	const fetch = async (input: string | URL | Request, init?: RequestInit) => {
		const request = new Request(input, init);
		const url = new URL(request.url);
		seen.push({ method: request.method, host: url.host, path: url.pathname, headers: request.headers, url });

		if (url.host === 'plc.test') {
			const did = decodeURIComponent(url.pathname.slice(1));

			return Response.json({
				'@context': ['https://www.w3.org/ns/did/v1', 'https://w3id.org/security/multikey/v1'],
				id: did,
				alsoKnownAs: [],
				verificationMethod: [
					{ id: `${did}#atproto`, type: 'Multikey', controller: did, publicKeyMultibase: signingKey },
					...[kemKeys.get(did) ?? []].flat().map((kemKey) => ({
						id: `${did}#atproto_kem`,
						type: 'Multikey',
						controller: did,
						publicKeyMultibase: kemKey.slice('did:key:'.length)
					}))
				],
				service: [
					{ id: '#atproto_pds', type: 'AtprotoPersonalDataServer', serviceEndpoint: 'https://pds.test' },
					{ id: '#atproto_labeler', type: 'AtprotoLabeler', serviceEndpoint: 'https://mod.test' }
				]
			});
		}

		const route = routes.get(`${request.method} ${url.pathname}`);

		if (route) return route(request, url);

		if (url.host === 'hv.test' && !url.pathname.startsWith('/admin/')) return happyView.fetch(request);

		return Response.json({ error: 'NotFound' }, { status: 404 });
	};

	vi.stubGlobal('fetch', fetch);

	return {
		routes,
		happyView,
		seen,
		kemKeys,
		/** How many backfills HappyView was asked for. */
		backfills: () => seen.filter((call) => call.host === 'hv.test' && call.path === '/admin/backfill').length
	};
}

/** A warn-level logger that keeps what it writes. */
function capture() {
	const { logger, notes } = writtenLog('warn');

	return { logger, notes };
}

let net: ReturnType<typeof stubNetwork>;

const running: App[] = [];

const start = async (env: Record<string, string | undefined> = {}, logger: Logger = silentLogger) => {
	const app = await createApp({ config: loadConfig({ ...ENV, ...env }), logger });
	running.push(app);

	return app;
};

const stop = async (app: App) => {
	running.splice(running.indexOf(app), 1);
	await app.stop();
};

beforeEach(() => {
	net = stubNetwork();
});

afterEach(async () => {
	for (const app of running.splice(0)) await app.stop();
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.unstubAllEnvs();
});

describe('createApp', () => {
	it('sends email through Resend and DMs through Bluesky chat when the config says so', async () => {
		const resend: URL[] = [];

		net.routes.set('POST /emails', (_request, url) => {
			resend.push(url);

			return Response.json({ id: 'email-1' });
		});
		net.routes.set('GET /xrpc/chat.bsky.convo.getConvoAvailability', () => Response.json({ canChat: true }));

		const app = await start({
			EMAIL_PROVIDER: 'resend',
			RESEND_API_KEY: 're_key',
			DM_PROVIDER: 'bluesky'
		});

		const signIn = await app.notificationChannels.onSignIn({
			did: NEON,
			scope: 'atproto account:email',
			optIn: true,
			session: async () => ({ email: 'neon@example.test', emailConfirmed: true })
		});

		expect(signIn).toBe('read');
		expect(resend.map((url) => url.href)).toEqual(['https://api.resend.com/emails']);

		expect(await app.dm?.availability(NEON)).toBe('ok');
		const chat = net.seen.find((call) => call.path === '/xrpc/chat.bsky.convo.getConvoAvailability');
		expect(chat?.headers.get('atproto-proxy')).toBe('did:web:api.bsky.chat#bsky_chat');
	});

	it('sends neither email nor DMs when both are off', async () => {
		const app = await start({ EMAIL_PROVIDER: 'none', DM_PROVIDER: 'none' });

		const signIn = await app.notificationChannels.onSignIn({
			did: NEON,
			scope: 'atproto account:email',
			optIn: true,
			session: async () => ({ email: 'neon@example.test', emailConfirmed: true })
		});

		// No confirmation email can go out, so the address waits without one.
		expect(signIn).toBe('limited');
		expect(app.dm).toBeNull();
	});

	it('gets user repo clients from OAuth sessions unless told otherwise', async () => {
		const app = await start();

		expect(await app.core.userClient(NEON)).toBeNull();
	});

	it("reads a linked group's shared session from the groups' OAuth client, and finds none stored ended", async () => {
		const app = await start();
		const staff = { did: ROOT, handle: null, roles: [], isAdmin: true, isStaff: true, spacesCapable: true };
		await app.groups.connect({ group: NEON, kind: 'performer', actor: staff, scope: 'atproto' });

		const event = { action: 'show.save', subject: NEON, subjectKind: 'show', summary: 'Announced a show' } as const;

		await expect(app.groups.write(staff, NEON, 'shows.manage', event, async () => null)).rejects.toThrow(
			GroupDisconnectedError
		);
		expect(await app.groups.connection(NEON)).toBe('disconnected');

		// Linking it again starts Local Network's own sign-in as the group, which can't find a host for it here.
		await expect(app.groups.link({ group: NEON, kind: 'performer', actor: staff })).rejects.toThrow(
			'Failed to resolve OAuth server metadata'
		);
	});

	it("registers a group space it reads for the group host's notices", async () => {
		const app = await start({ ...NO_KEY, SYNC_NOTIFY: 'true' });
		const staff = { did: ROOT, handle: null, roles: [], isAdmin: true, isStaff: true, spacesCapable: true };
		await app.groups.connect({ group: NEON, kind: 'performer', actor: staff, scope: 'atproto' });

		const members = `at:space/${NEON}/org.atgrp.members/self`;

		// The group has no session to restore here, so asking for a credential stops at the delegation token, after
		// registering.
		await expect(app.groups.renew(NEON, members)).rejects.toThrow(GroupDisconnectedError);

		expect(await app.db.selectFrom('groupSpace').select('spaceUri').execute()).toEqual([{ spaceUri: members }]);
	});

	it.for([
		['through its session', {}, GroupDisconnectedError],
		['nowhere while pauseGroupReads is on', { FLAG_OVERRIDES: 'pauseGroupReads=on' }, SpaceUnavailableError]
	] as const)("reads a group's space %s", async ([, env, refusal]) => {
		const app = await start({ ...NO_KEY, ...env });
		const space = `at:space/${NEON}/computer.localnetwork.space.party/self`;

		// The group never granted a session here, so a read through it stops there.
		await expect(app.core.spaceReader.list({ space, collection: NOTE })).rejects.toThrow(refusal);
	});

	it("fetches a space's blob from the repo's PDS with a space credential", async () => {
		const blobs: URL[] = [];

		net.routes.set('GET /xrpc/com.atproto.space.getBlob', (request, url) => {
			blobs.push(url);
			const typed = url.searchParams.get('cid') === 'typed';

			return new Response(new Uint8Array([1, 2, 3]), {
				headers: typed ? { 'content-type': 'image/png' } : {}
			});
		});

		const app = await start();
		const space = app.spaces.staff;

		expect(await app.core.fetchSpaceBlob!(space, NEON, 'typed')).toEqual({
			bytes: new Uint8Array([1, 2, 3]),
			mimeType: 'image/png'
		});
		expect((await app.core.fetchSpaceBlob!(space, NEON, 'untyped')).mimeType).toBe('application/octet-stream');

		expect(Object.fromEntries(blobs[0].searchParams)).toEqual({ space, repo: NEON, cid: 'typed' });
		const call = net.seen.find((seen) => seen.path === '/xrpc/com.atproto.space.getBlob');
		expect(call?.headers.get('authorization')).toMatch(/^Atproto-Space-Credential /);
	});

	it("reads a space's records straight from the space, leaving every table's row count as it was", async () => {
		const app = await start();
		const space = app.spaces.staff;
		const host = await FakeSpaceHost.create(space);
		const reader = app.core.spaceReader;
		await host.put(NEON, NOTE, 'a', { $type: NOTE, text: 'hi' });
		net.kemKeys.set(NEON, host.kemKey(NEON)!);

		for (const nsid of ['listWriters', 'getRepo', 'getRecord'])
			net.routes.set(`GET /xrpc/com.atproto.space.${nsid}`, (request) => host.fetch(request));

		const rowCounts = async () => {
			const tables = await sql<{ name: string }>`
				SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT GLOB 'sqlite_*' ORDER BY name
			`.execute(app.db);

			return Promise.all(
				tables.rows.map(async ({ name }) => {
					const { rows } = await sql<{ rows: number }>`SELECT count(*) AS rows FROM ${sql.table(name)}`.execute(app.db);

					return [name, rows[0].rows];
				})
			);
		};

		const before = await rowCounts();

		expect(await reader.list({ space, collection: NOTE })).toMatchObject([{ repo: NEON, value: { text: 'hi' } }]);
		expect(await reader.get({ space, repo: NEON, collection: NOTE, rkey: 'a' })).toMatchObject({
			value: { text: 'hi' }
		});
		expect(before.length).toBeGreaterThan(10);
		expect(await rowCounts()).toEqual(before);
	});

	it("fetches a public blob from the account's PDS, refusing failures and blobs over the limit", async () => {
		const endless = streamed(64);

		const stream = (bytes: number) =>
			new ReadableStream({
				start(controller) {
					controller.enqueue(new Uint8Array(bytes));
					controller.close();
				}
			});

		// Answers fetchBlob's read from the PDS, which blob.ts's own ast-grep-ignore allows.
		// ast-grep-ignore: no-direct-pds-read
		net.routes.set('GET /xrpc/com.atproto.sync.getBlob', (_request, url) => {
			const cid = url.searchParams.get('cid');

			if (url.searchParams.get('did') !== NEON) return new Response(null, { status: 400 });

			if (cid === 'typed') return new Response(stream(3), { headers: { 'content-type': 'image/png' } });

			if (cid === 'untyped') return new Response(stream(3));

			if (cid === 'declared-large') return new Response(stream(3), { headers: { 'content-length': '100' } });

			if (cid === 'large') return new Response(stream(10));

			if (cid === 'endless') return new Response(endless.body);

			return new Response(null, { status: 404 });
		});

		const app = await start();

		expect(await app.core.fetchBlob!(NEON, 'typed', 5)).toEqual({ bytes: new Uint8Array(3), mimeType: 'image/png' });
		expect((await app.core.fetchBlob!(NEON, 'untyped', 5)).mimeType).toBe('application/octet-stream');
		await expect(app.core.fetchBlob!(NEON, 'gone', 5)).rejects.toThrow('getBlob gone: HTTP 404');
		await expect(app.core.fetchBlob!(NEON, 'declared-large', 5)).rejects.toThrow('blob declared-large is too large');
		await expect(app.core.fetchBlob!(NEON, 'large', 5)).rejects.toThrow('blob large is too large');
		await expect(app.core.fetchBlob!(NEON, 'endless', 5)).rejects.toThrow('Response too large');
		expect(endless.made()).toBeLessThan(40 * MEBIBYTE);
	});

	it("stops reading a PDS's answer to the OAuth client past the cap", async () => {
		const answer = streamed(64);

		net.routes.set(
			'GET /.well-known/oauth-protected-resource',
			() => new Response(answer.body, { headers: { 'content-type': 'application/json' } })
		);
		const app = await start();

		await expect(app.oauth.client.authorize('https://pds.test/')).rejects.toThrow('https://pds.test');
		expect(answer.made()).toBeGreaterThan(30 * MEBIBYTE);
		expect(answer.made()).toBeLessThan(40 * MEBIBYTE);
	});

	it('plays PDS recordings only for performers, as HappyView lists them', async () => {
		const app = await start();

		// HappyView lists no DJs, so nobody performs here.
		expect(await app.recordings.audio(NEON, 'bafy')).toBeNull();
		expect(net.seen.some((call) => call.host === 'hv.test' && call.path.startsWith('/xrpc/'))).toBe(true);
	});

	it.each([
		['true', true],
		['false', false]
	])("registers at its public URL for a watched space's updates when SYNC_NOTIFY is %s", async (notify, registers) => {
		const authorizing = net.routes.get('POST /xrpc/com.atproto.space.authorizeSpaceSync')!;
		const asked: { notify?: unknown }[] = [];

		net.routes.set('POST /xrpc/com.atproto.space.authorizeSpaceSync', async (request, url) => {
			asked.push(await request.clone().json());

			return authorizing(request, url);
		});

		const app = await start({ ...NO_KEY, SYNC_NOTIFY: notify });
		const space = app.spaces.staff;
		await app.syncer.watch(space);
		await app.syncer.sync(space).catch(() => undefined);

		const { notifyToken } = await app.db
			.selectFrom('spaceWatch')
			.select('notifyToken')
			.where('spaceUri', '=', space)
			.executeTakeFirstOrThrow();

		expect(asked).toEqual([
			{
				space,
				credentialKey: expect.any(String),
				delegationToken: 'delegation',
				...(registers && { notify: { endpoint: app.config.publicUrl, token: notifyToken } })
			}
		]);
	});

	it('reads the recordings of a DJ staff list', async () => {
		const listing = { $type: COLLECTION.listingProfile, subject: NEON, createdAt: '2026-10-30T00:00:00.000Z' };
		const cid = (await cidForLex(jsonToLex(listing))).toString();
		await net.happyView.ingest({ did: ROOT, collection: COLLECTION.listingProfile, rkey: NEON, cid, record: listing });
		const app = await start(NO_KEY);

		const reads = () => net.seen.filter((call) => call.url.searchParams.get('collection') === COLLECTION.djRecording);

		// Neon has no recordings, but as a listed DJ their records are looked through.
		expect(await app.recordings.audio(NEON, 'bafy')).toBeNull();
		expect(reads().length).toBeGreaterThan(0);
	});

	it('watches a space a service asks for and syncs it in the background, keeping a failed sync for later', async () => {
		const app = await start(NO_KEY);
		const space = app.spaces.staff;

		// The PDS has no space reads, so the first sync fails without failing the call.
		await app.core.watchSpace!(space);
		await vi.waitFor(async () => {
			const watch = await app.db
				.selectFrom('spaceWatch')
				.select('lastError')
				.where('spaceUri', '=', space)
				.executeTakeFirstOrThrow();

			expect(watch.lastError).toBeTruthy();
		});
	});

	it('reports no backups without a bucket', async () => {
		const app = await start();

		expect(app.backupStatus).toBeNull();
	});
});

describe('syncDirectory', () => {
	it('has HappyView re-read the older records once per record script version it serves, and uploads nothing', async () => {
		const app = await start({ USERINPUT_SPACE: BUGS });

		expect(app.directorySync).toEqual({ at: expect.any(String), error: null });

		const writes = net.seen.filter(
			(call) => call.host === 'hv.test' && call.method !== 'GET' && call.path !== '/admin/backfill'
		);

		expect(writes).toEqual([]);

		const refreshed = await app.db
			.selectFrom('kv')
			.select('key')
			.where('key', 'like', 'happyview_refreshed:%')
			.execute();

		expect(refreshed.map((row) => row.key)).toEqual(
			expect.arrayContaining([
				`happyview_refreshed:${COLLECTION.djSet}`,
				`happyview_refreshed:${VERIFICATION}`,
				'happyview_refreshed:app.userinput.space',
				`happyview_refreshed:${COLLECTION.follow}`
			])
		);

		// Nothing changed since, so a second round asks for nothing.
		const before = net.backfills();
		await app.refreshRecords();
		expect(net.backfills()).toBe(before);

		// A deploy changes the set script, so the next round re-reads sets, and only sets.
		net.routes.set('GET /admin/scripts', () =>
			Response.json(
				RECORD_SCRIPTS.map((script) =>
					script.id === `record.index:${COLLECTION.djSet}` ? { ...script, body: `${script.body} // edited` } : script
				)
			)
		);
		await app.refreshRecords();
		expect(net.backfills()).toBe(before + 1);
	});

	it("keeps a failed sync's error for the System page instead of throwing", async () => {
		net.routes.set('POST /admin/backfill', () => new Response('down', { status: 500 }));
		const app = await start();

		expect(app.directorySync).toEqual({ at: expect.any(String), error: expect.stringContaining('HTTP 500') });
	});

	it('syncs on a HappyView that refuses every re-read of an account, logs it, and stops asking', async () => {
		// The hosted instance's answer since HappyView 3.0.0-beta.43, as production logged it on 2026-12-19.
		net.routes.set('POST /admin/backfill', async (request) => {
			const { collection, dids } = z
				.object({ collection: z.string(), dids: z.array(z.string()).optional() })
				.parse(await request.json());

			return dids
				? Response.json({ error: `${collection} is backfilled as a whole, not per account` }, { status: 400 })
				: Response.json({ id: 'job', status: 'running' }, { status: 201 });
		});
		const { logger, notes } = writtenLog('info');
		const app = await start({}, logger);
		const said = (message: string) => notes().filter((note) => note.message === message);

		expect(app.directorySync).toEqual({ at: expect.any(String), error: null });
		expect(
			said("HappyView re-reads none of the root's records of these collections, so its crawl brings them")
		).toMatchObject([{ collections: [COLLECTION.listingProfile, COLLECTION.listing] }]);
		expect(said('HappyView re-reads no account of this collection')).toContainEqual(
			expect.objectContaining({ collection: COLLECTION.djSet })
		);
		expect(said('could not have HappyView re-read a collection')).toEqual([]);

		const before = net.backfills();
		await app.refreshRecords();
		expect(net.backfills()).toBe(before);
	});

	it("keeps an error that isn't an Error as text", async () => {
		// A body that fails with a bare string, which is what reading it rejects with.
		net.routes.set(
			'POST /admin/backfill',
			() =>
				new Response(
					new ReadableStream({
						start(controller) {
							controller.error('connection reset');
						}
					})
				)
		);
		const app = await start();

		expect(app.directorySync?.error).toBe('connection reset');
	});

	it("re-reads nothing while it can't read HappyView's record scripts, and logs the collections it serves none for", async () => {
		net.routes.set('GET /admin/scripts', () => new Response('down', { status: 500 }));
		const { logger, notes } = capture();
		const app = await start({}, logger);

		expect(app.directorySync?.error).toBeNull();
		expect(notes().map((note) => note.message)).toContain("could not read HappyView's record scripts");

		const refreshed = await app.db
			.selectFrom('kv')
			.select('key')
			.where('key', 'like', 'happyview_refreshed:%')
			.execute();

		expect(refreshed).toEqual([]);

		net.routes.set('GET /admin/scripts', () => Response.json(RECORD_SCRIPTS.slice(1)));
		await app.refreshRecords();

		const missing = notes().filter(
			(note) => note.message === 'HappyView serves no record script for a collection the app re-reads'
		);

		expect(missing.map((note) => note.collection)).toEqual([DJ_COLLECTIONS[0]]);
	});

	it("logs the collections HappyView couldn't re-read, and still marks the sync done", async () => {
		// The DJ listings can't be read, so the DJs to re-read can't be listed.
		net.routes.set(DJ_LISTINGS, () => new Response('down', { status: 500 }));
		const { logger, notes } = capture();
		const app = await start({}, logger);

		expect(app.directorySync?.error).toBeNull();

		const failed = notes().filter((note) => note.message === 'could not have HappyView re-read older records');
		expect(failed.map((line) => line.collection)).toContain(COLLECTION.djSet);
		expect(notes().some((note) => note.message === 'could not re-read shows')).toBe(true);

		const verification = await app.db
			.selectFrom('kv')
			.select('key')
			.where('key', '=', `happyview_refreshed:${VERIFICATION}`)
			.executeTakeFirst();

		expect(verification).toBeDefined();
	});

	it('starts no re-reads of older records or shows while pauseBackfills is on, saying so', async () => {
		const collections: string[] = [];

		net.routes.set('POST /admin/backfill', async (request) => {
			collections.push(z.object({ collection: z.string() }).parse(await request.json()).collection);

			return Response.json({ id: 'job', status: 'running' }, { status: 201 });
		});
		const { logger, notes } = writtenLog('info');
		const app = await start({ FLAG_OVERRIDES: 'pauseBackfills=on' }, logger);
		await app.refreshRecords();

		const refreshed = await app.db
			.selectFrom('kv')
			.select('key')
			.where('key', 'like', 'happyview_refreshed:%')
			.execute();

		expect(refreshed).toEqual([]);
		await vi.waitFor(() =>
			expect(
				notes()
					.filter((note) => note.flag === 'pauseBackfills')
					.map((note) => z.string().parse(note.round))
					.toSorted((a, b) => a.localeCompare(b))
			).toEqual(['refresh-records', 'refresh-records', 'reindex-shows'])
		);
		// The root's listings still, which the directory needs to list anything.
		expect(collections).toEqual([COLLECTION.listingProfile, COLLECTION.listing]);
	});

	it('leaves HappyView alone without an API key', async () => {
		const app = await start(NO_KEY);

		await app.refreshRecords();
		expect(app.directorySync).toBeNull();
		expect(net.seen.some((call) => call.host === 'hv.test')).toBe(false);
	});
});

describe('start', () => {
	beforeEach(() => {
		vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
	});

	const getSpaces = () => net.seen.filter((call) => call.path === '/xrpc/com.atproto.space.getSpace').length;

	it('runs the sync on its interval, logs a round that fails, and skips rounds while one still runs', async () => {
		let release = () => {};

		const { logger, notes } = capture();
		const app = await start({}, logger);
		app.start();

		// Bootstrap's first call to the PDS fails, so the round is logged.
		await vi.advanceTimersByTimeAsync(1_000);
		expect(getSpaces()).toBe(1);
		await vi.waitFor(() =>
			expect(notes()).toContainEqual(expect.objectContaining({ message: 'background task failed', task: 'sync' }))
		);

		// Now it hangs: the next rounds wait for it.
		net.routes.set(
			'GET /xrpc/com.atproto.space.getSpace',
			() =>
				new Promise<Response>((resolve) => {
					release = () => resolve(Response.json({ error: 'NotFound' }, { status: 404 }));
				})
		);
		await vi.advanceTimersByTimeAsync(1_000);
		await vi.advanceTimersByTimeAsync(1_000);
		await vi.advanceTimersByTimeAsync(1_000);
		expect(getSpaces()).toBe(2);

		release();
		await vi.advanceTimersByTimeAsync(1_000);
		await vi.waitFor(() => expect(getSpaces()).toBe(3));
	});

	it('retries a failed directory sync, then re-reads older records on later rounds', async () => {
		const backfill = net.routes.get('POST /admin/backfill')!;
		net.routes.set('POST /admin/backfill', () => new Response('down', { status: 500 }));
		net.routes.set(DJ_LISTINGS, () => new Response('down', { status: 500 }));
		const app = await start();
		app.start();
		expect(app.directorySync?.error).toContain('HTTP 500');

		net.routes.set('POST /admin/backfill', backfill);
		await vi.advanceTimersByTimeAsync(1_000);
		await vi.waitFor(() => expect(app.directorySync?.error).toBeNull());

		// The DJ collections still wait on the listings, so each round asks for them again.
		const lists = () => net.seen.filter((call) => call.path === `/xrpc/${DIRECTORY.listRecords}`).length;
		const before = lists();
		await vi.advanceTimersByTimeAsync(1_000);
		await vi.waitFor(() => expect(lists()).toBeGreaterThan(before));
	});

	it('does nothing to HappyView on its rounds without an API key', async () => {
		const app = await start(NO_KEY);
		app.start();

		await vi.advanceTimersByTimeAsync(3_000);
		expect(net.seen.some((call) => call.host === 'hv.test')).toBe(false);
	});

	it('syncs the spaces on later rounds once a bootstrap has gone through', async () => {
		const policies = new Map<string, unknown>();

		net.routes.set('GET /xrpc/com.atproto.space.getSpace', (_request, url) => {
			const uri = url.searchParams.get('space')!;

			return Response.json({ space: uri, policy: policies.get(uri) });
		});
		net.routes.set('GET /xrpc/com.atproto.space.listSpaces', () => Response.json({ spaces: [] }));
		net.routes.set('GET /xrpc/com.atproto.memberspace.listMembers', () => Response.json({ members: [] }));
		// Answers the root's reads of its own repo at bootstrap.
		// ast-grep-ignore: no-direct-pds-read
		net.routes.set('GET /xrpc/com.atproto.repo.listRecords', () => Response.json({ records: [] }));

		const app = await start(NO_KEY);

		for (const { uri, policy } of rootSpacePolicies(app.spaces)) policies.set(uri, policy);
		app.start();

		const lists = () => net.seen.filter((call) => call.path === '/xrpc/com.atproto.space.listWriters').length;

		// The first round bootstraps, which syncs every root space once.
		await vi.advanceTimersByTimeAsync(1_000);
		await vi.waitFor(() => expect(lists()).toBe(rootSpacePolicies(app.spaces).length));

		// Later rounds sync again without checking the spaces exist.
		await vi.advanceTimersByTimeAsync(1_000);
		await vi.waitFor(() => expect(lists()).toBe(2 * rootSpacePolicies(app.spaces).length));
		expect(getSpaces()).toBe(rootSpacePolicies(app.spaces).length);
	});

	describe('reconciler rounds', () => {
		const STALE = `at://${ROOT}/${COLLECTION.listing}/gone`;

		/** The root's repo has the listing of a space that's gone, which the listings round deletes. */
		beforeEach(() => {
			// ast-grep-ignore: no-direct-pds-read
			net.routes.set('GET /xrpc/com.atproto.repo.listRecords', (_request, url) =>
				Response.json({
					records:
						url.searchParams.get('collection') === COLLECTION.listing
							? [{ uri: STALE, cid: 'bafyreie5737gdxlw5i64vzichcalba3z2v5n6icifvx5xytvske7mr3hpm', value: {} }]
							: []
				})
			);
			net.routes.set('POST /xrpc/com.atproto.repo.deleteRecord', () => Response.json({}));
		});

		const deletes = () => net.seen.filter((call) => call.path === '/xrpc/com.atproto.repo.deleteRecord').length;

		// No sync round in the hour, so only the hourly rounds reach the root's PDS.
		const HOURLY = { ...NO_KEY, SYNC_POLL_INTERVAL_MS: '864000000' };

		it('fix what drifted in the root repo each hour', async () => {
			const app = await start(HOURLY);
			app.start();

			await vi.advanceTimersByTimeAsync(60 * 60_000);
			await vi.waitFor(() => expect(deletes()).toBe(1));
		});

		it('skip every round that writes while pauseReconcilers is on, saying so, and write nothing', async () => {
			const { logger, notes } = writtenLog('info');
			const app = await start({ ...HOURLY, FLAG_OVERRIDES: 'pauseReconcilers=on' }, logger);
			app.start();

			await vi.advanceTimersByTimeAsync(60 * 60_000);
			const skipped = () => notes().filter((note) => note.flag === 'pauseReconcilers');

			await vi.waitFor(() =>
				expect(new Set(skipped().map((note) => note.round))).toEqual(
					new Set(['staff-spaces', 'shared-spaces', 'listings', 'calendar-copies'])
				)
			);
			expect(deletes()).toBe(0);
			// Only the venue-blocks and unclaimed-djs rounds, which read the root's records into the index and write nothing
			// there.
			expect(
				net.seen
					.filter((call) => call.host === 'pds.test' && call.path !== '/xrpc/com.atproto.server.createSession')
					.map((call) => [call.path.split('.').at(-1), call.url.searchParams.get('collection')])
			).toEqual([
				['listRecords', COLLECTION.performerUnclaimed],
				['listRecords', COLLECTION.venueBlock]
			]);
			expect(notes().some((note) => note.message === 'reconciled venue blocks')).toBe(true);
		});

		it('skip the rounds that write once pauseReconcilers is saved at 100%, with no account to ask for', async () => {
			const { logger, notes } = writtenLog('info');
			const app = await start(HOURLY, logger);
			await app.flags.indexFlag(`at://${ROOT}/${COLLECTION.staffFlag}/pauseReconcilers`, {
				key: 'pauseReconcilers',
				everyone: false,
				percentage: 100,
				groups: [],
				dids: [],
				updatedBy: ROOT,
				updatedAt: nowIso()
			});
			app.start();

			await vi.advanceTimersByTimeAsync(60 * 60_000);
			await vi.waitFor(() =>
				expect(notes().filter((note) => note.flag === 'pauseReconcilers' && note.round === 'listings')).toHaveLength(1)
			);
			expect(deletes()).toBe(0);
		});

		it('skip the rounds a bootstrap runs while pauseReconcilers is on', async () => {
			const { logger, notes } = writtenLog('info');
			const app = await start({ ...NO_KEY, FLAG_OVERRIDES: 'pauseReconcilers=on' }, logger);
			const policies = new Map(rootSpacePolicies(app.spaces).map(({ uri, policy }) => [uri, policy]));

			net.routes.set('GET /xrpc/com.atproto.space.getSpace', (_request, url) => {
				const policy = policies.get(url.searchParams.get('space')!);

				return policy
					? Response.json({ space: url.searchParams.get('space'), policy })
					: Response.json({ error: 'NotFound' }, { status: 404 });
			});
			net.routes.set('GET /xrpc/com.atproto.space.listSpaces', () => Response.json({ spaces: [] }));

			await app.bootstrap();

			expect(
				new Set(
					notes()
						.filter((note) => note.flag === 'pauseReconcilers')
						.map((note) => note.round)
				)
			).toEqual(new Set(['staff-spaces', 'shared-spaces', 'listings', 'calendar-copies']));
			expect(deletes()).toBe(0);
			expect(notes().some((note) => note.message === 'reconciled venue blocks')).toBe(true);
		});
	});

	it("logs that it couldn't resume notification delivery when the outbox can't be read", async () => {
		const { logger, notes } = capture();
		const app = await start(NO_KEY, logger);
		await app.db.schema.dropTable('notificationDelivery').execute();

		app.start();
		await vi.waitFor(() =>
			expect(notes()).toContainEqual(expect.objectContaining({ message: 'could not resume notification delivery' }))
		);
	});

	it('clears OAuth states older than an hour each hour, and nothing once stopped', async () => {
		// A sync round every ten days, so the hour doesn't bring a sync each second.
		const app = await start({ ...NO_KEY, SYNC_POLL_INTERVAL_MS: '864000000' });
		const old = new Date(Date.now() - 2 * 60 * 60_000).toISOString();

		await app.db
			.insertInto('oauthState')
			.values([
				{ key: 'old', value: '{}', updatedAt: old },
				{ key: 'new', value: '{}', updatedAt: nowIso() }
			])
			.execute();
		app.start();

		await vi.advanceTimersByTimeAsync(60 * 60_000);
		await vi.waitFor(async () => {
			const keys = await app.db.selectFrom('oauthState').select('key').execute();
			expect(keys.map((row) => row.key)).toEqual(['new']);
		});

		await stop(app);
		const calls = net.seen.length;
		await vi.advanceTimersByTimeAsync(60 * 60_000);
		expect(net.seen.length).toBe(calls);
		await expect(app.db.selectFrom('kv').selectAll().execute()).rejects.toThrow('driver has already been destroyed');
	});
});

describe('backups', () => {
	it('backs the database up when started, then on the first hourly round of each new day', async () => {
		vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
		const s3 = await fakeS3();
		const dir = await mkdtemp(join(tmpdir(), 'app-backup-'));

		try {
			const databasePath = join(dir, 'app.db');

			// A sync round every ten days, so a day's hourly rounds don't bring a sync each second.
			const app = await start({
				...NO_KEY,
				DATABASE_PATH: databasePath,
				SYNC_POLL_INTERVAL_MS: '864000000',
				...s3.env
			});

			expect(app.backupStatus).toEqual({ latestAt: null, lastAttempt: null, stale: false });
			app.start();

			await s3.stored(1);

			vi.setSystemTime(Date.now() + 86_400_000);
			await vi.advanceTimersByTimeAsync(60 * 60_000);
			await s3.stored(2);
			await stop(app);
		} finally {
			await s3.close();
			await rm(dir, { recursive: true, force: true });
		}
	});
});

describe('notification delivery', () => {
	it.each([
		['on', 'sent', 1],
		['off', 'skipped', 0]
	])("goes by the app's flags: with inboxEmail %s, a due email is %s", async (flag, status, sent) => {
		vi.useFakeTimers({ toFake: ['Date'] });
		const emails: string[] = [];

		net.routes.set('POST /emails', async (request) => {
			emails.push(z.object({ text: z.string() }).parse(await request.json()).text);

			return Response.json({ id: `email-${emails.length}` });
		});

		const app = await start({
			...NO_KEY,
			EMAIL_PROVIDER: 'resend',
			RESEND_API_KEY: 're_key',
			FLAG_OVERRIDES: `inboxEmail=${flag}`
		});

		await app.notificationChannels.onSignIn({
			did: NEON,
			scope: 'atproto account:email',
			optIn: true,
			session: async () => ({ email: 'neon@example.test', emailConfirmed: true })
		});
		const link = new URL(z.string().parse(emails[0].match(/https:\S+/)?.[0]));
		expect(await app.notificationChannels.confirmEmail(link.searchParams.get('t') ?? '')).toBe('confirmed');

		await app.notifications.notify({
			kind: 'booking.message',
			to: [NEON],
			key: 'first',
			subject: `at:space/${ROOT}/computer.localnetwork.booking/3mabc`,
			data: { skey: '3mabc', title: 'first', performerName: 'Neon Tide', from: 'promoter' },
			href: '/dashboard/bookings/3mabc',
			at: new Date().toISOString()
		});
		vi.setSystemTime(Date.now() + 2 * 60_000);
		await app.outbox.processDue();

		const deliveries = await app.db.selectFrom('notificationDelivery').select('status').execute();
		expect(deliveries.map((row) => row.status)).toEqual([status]);
		expect(emails.length - 1).toBe(sent);
	});
});

describe('a takedown from the moderation labeler', () => {
	beforeEach(() => {
		vi.useFakeTimers({ toFake: ['Date'] });
		net.routes.set('GET /xrpc/com.atproto.sync.getRepoStatus', () => Response.json({ active: true }));
	});

	/** The moderation labeler answering with `labels`, unless MODERATION_LABELER turns it off. */
	const labeled = (...labels: ReturnType<typeof takedownLabel>[]) =>
		net.routes.set('GET /xrpc/com.atproto.label.queryLabels', () => Response.json({ labels }));

	it('hides an account its own PDS calls active until the takedown is lifted', async () => {
		const app = await start();

		labeled(takedownLabel(NEON));
		expect(await app.accountStatuses.status(NEON)).toBe('takendown');

		labeled(takedownLabel(NEON), liftedLabel(NEON));
		vi.setSystemTime(Date.now() + 31 * 60_000);
		await app.accountStatuses.status(NEON);
		await vi.waitFor(async () => expect(await app.accountStatuses.status(NEON)).toBe('active'));
	});

	it('hides a record it took down, and asks no labeler when MODERATION_LABELER is none', async () => {
		const set = `at://${NEON}/${COLLECTION.djSet}/3kset`;
		labeled(takedownLabel(set));

		expect(await (await start()).core.takedowns([set])).toMatchObject({ val: '!takedown' });

		const off = await start({ MODERATION_LABELER: 'none' });

		expect([await off.core.takedowns([set]), await off.accountStatuses.status(NEON)]).toEqual([null, 'active']);
	});
});

describe('a reinstated account', () => {
	/** What NEON's PDS answers getRepoStatus with. */
	let status: string;
	/** The collections HappyView was asked to re-read NEON's records of. */
	let reread: string[];
	/** A collection whose re-read HappyView fails. */
	let failing: string | undefined;

	beforeEach(() => {
		vi.useFakeTimers({ toFake: ['Date'] });
		status = 'takendown';
		reread = [];
		failing = undefined;

		net.routes.set('GET /xrpc/com.atproto.sync.getRepoStatus', () =>
			Response.json(status === 'active' ? { active: true } : { active: false, status })
		);
		net.routes.set('POST /admin/backfill', async (request) => {
			const body = z.object({ collection: z.string(), dids: z.array(z.string()) }).parse(await request.json());

			if (body.dids.includes(NEON)) reread.push(body.collection);

			if (body.collection === failing) return new Response('down', { status: 500 });

			return Response.json({ id: 'job', status: 'running' }, { status: 201 });
		});
	});

	/** Sees NEON taken down, then has the status asked again once it's stale and finds NEON active. */
	const reinstate = async (app: App) => {
		expect(await app.accountStatuses.status(NEON)).toBe('takendown');
		status = 'active';
		vi.setSystemTime(Date.now() + 31 * 60_000);
		await app.accountStatuses.status(NEON);
	};

	const sorted = (collections: readonly string[]) => collections.toSorted((a, b) => a.localeCompare(b));

	const warnings = (notes: () => { message: string }[]) =>
		notes().filter((note) => note.message === "a reinstated account's records may not all be back");

	it("has HappyView re-read the account's records of every DJ collection", async () => {
		const { logger, notes } = capture();
		const app = await start({}, logger);

		await reinstate(app);
		await vi.waitFor(() => expect(sorted(reread)).toEqual(sorted(DJ_COLLECTIONS)));

		// Joining the re-reads under way waits for them, and a turn of the event loop lets the reinstatement finish.
		const done = await Promise.all(DJ_COLLECTIONS.map((collection) => app.backfills.backfill(collection, [NEON])));
		expect(done.every(Boolean)).toBe(true);
		await new Promise((resolve) => setImmediate(resolve));
		expect(warnings(notes)).toEqual([]);
	});

	it.each<[string, Record<string, string>, (app: App) => Promise<void>, readonly string[]]>([
		[
			"HappyView can't re-read one collection",
			{},
			async () => {
				failing = COLLECTION.djSet;
			},
			[COLLECTION.djSet]
		],
		['pauseBackfills is on', { FLAG_OVERRIDES: 'pauseBackfills=on' }, async () => undefined, DJ_COLLECTIONS],
		[
			"the flags can't be read",
			{},
			async (app) => {
				await app.db.schema.dropTable('flagGroup').execute();
				// Forgets the flags read so far, so the next check reads them again.
				await app.flags.removeFlagByUri(`at:space/${ROOT}/gone`);
			},
			DJ_COLLECTIONS
		]
	])('logs the collections that may not be back when %s', async (_when, env, setup, unread) => {
		const { logger, notes } = capture();
		const app = await start(env, logger);
		await setup(app);

		await reinstate(app);
		await vi.waitFor(() => expect(warnings(notes)).toHaveLength(1));
		expect(warnings(notes)[0]).toMatchObject({ did: NEON, collections: [...unread] });
	});
});

describe('getApp', () => {
	it('starts one app for the process, and tries again after a failed start', async () => {
		for (const [name, value] of Object.entries({ ...ENV, ...NO_KEY })) vi.stubEnv(name, value);
		// getApp and getConfig keep what they made in their modules, so without a fresh copy a second run of this test
		// would get the first run's app.
		vi.resetModules();
		const { getApp } = await import('./app');
		net.routes.set('POST /xrpc/com.atproto.server.createSession', () =>
			Response.json({ error: 'AuthenticationRequired' }, { status: 401 })
		);

		await expect(getApp()).rejects.toThrow('AuthenticationRequired');

		net.routes.set('POST /xrpc/com.atproto.server.createSession', () =>
			Response.json({ did: ROOT, handle: 'root.test', accessJwt: 'a', refreshJwt: 'r' })
		);
		const app = await getApp();
		running.push(app);

		expect(app.rootDid).toBe(ROOT);
		expect(await getApp()).toBe(app);
	});
});

describe('services the app wires', () => {
	it("reads the viewer's Keytrace proofs through HappyView, live, when they claim an unclaimed DJ", async () => {
		const app = await start(NO_KEY);
		const now = nowIso();
		const record = { name: 'Neon', links: [{ url: 'https://neon.test' }], createdAt: now };
		await app.db
			.insertInto('unclaimedDj')
			.values({
				uri: `at://${ROOT}/${COLLECTION.performerUnclaimed}/abcdefghijklm`,
				rkey: 'abcdefghijklm',
				name: 'Neon',
				nameKey: 'neon',
				linkKeys: '[]',
				claimedBy: null,
				record: JSON.stringify(record),
				cid: 'c',
				updatedAt: now
			})
			.execute();

		const claiming = async () => app.unclaimedDjs.proveWithKeytrace((await app.viewer(NEON))!, 'abcdefghijklm');

		const service = [
			{ id: '#atproto_pds', type: 'AtprotoPersonalDataServer', serviceEndpoint: 'https://pds.example.com' }
		];

		let answer: ReturnType<Web> = { status: 503, body: {} };
		net.happyView.web = (url) =>
			url === `https://plc.directory/${NEON}` ? { status: 200, body: { id: NEON, service } } : answer;

		// Their PDS doesn't answer, so whether they have one isn't known.
		await expect(claiming()).rejects.toThrow("Couldn't check your Keytrace proofs. Try again in a minute.");

		answer = { status: 200, body: { records: [] } };
		await expect(claiming()).rejects.toThrow("None of your Keytrace proofs are for this DJ's links");

		expect(net.seen.map(({ path }) => path)).toContain(`/xrpc/${DIRECTORY.listProofs}`);
		expect(new URL(net.happyView.requests.at(-1) ?? '').searchParams.get('collection')).toBe('dev.keytrace.claim');
		// HappyView asks their PDS, and the app never does.
		expect(net.seen.filter(({ url }) => url.searchParams.get('collection') === 'dev.keytrace.claim')).toEqual([]);
	});
});

describe('viewer', () => {
	it('names an account the app has never seen without roles', async () => {
		const app = await start();

		expect(await app.viewer(NEON)).toEqual({
			did: NEON,
			handle: null,
			roles: [],
			isAdmin: false,
			isStaff: false,
			spacesCapable: false
		});
	});
});
