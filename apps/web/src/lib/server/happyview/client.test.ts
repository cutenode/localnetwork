import type { JsonValue } from '@atproto/lex-json';
import { HappyViewSession, importJwk } from '@happyview/oauth-client-node';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { COLLECTION } from '#lib/nsid.ts';
import { FakeHappyView } from '../testing/happyview';
import { HappyViewClient, HappyViewError } from './client';

const URL_BASE = 'http://happyview.test';

/** A HappyView that answers every request with `body`, and remembers what it was asked. */
function serving(body: JsonValue, status = 200) {
	const requests: Request[] = [];

	const fetch: typeof globalThis.fetch = async (input, init) => {
		requests.push(new Request(input, init));

		return Response.json(body, { status });
	};

	return { requests, fetch };
}

describe('HappyViewClient', () => {
	it('sends params the way XRPC does, with arrays as repeated keys', async () => {
		const happyView = serving({ matches: [] });
		const client = new HappyViewClient({ url: URL_BASE, fetch: happyView.fetch });

		await client.query('matchPerformers', {
			latE6: 52_520_000,
			genres: ['deep house', 'techno'],
			formats: [],
			includeOutOfRange: true,
			setType: undefined
		});

		// HappyView percent-decodes without reading `+` as a space.
		expect(happyView.requests[0].url).toBe(
			`${URL_BASE}/xrpc/computer.localnetwork.directory.matchPerformers?latE6=52520000&genres=deep%20house&genres=techno&includeOutOfRange=true`
		);
	});

	it('refuses params its lexicon does not allow, before asking', async () => {
		const happyView = serving({ performers: [], total: 0 });
		const client = new HappyViewClient({ url: URL_BASE, fetch: happyView.fetch });

		await expect(client.query('searchPerformers', { limit: 500 })).rejects.toThrow(/limit/);
		await expect(client.query('getShows', { uris: ['not a uri'] })).rejects.toThrow(/uris/);
		expect(happyView.requests).toEqual([]);
	});

	it('rejects answers that do not match the lexicon', async () => {
		const client = (body: JsonValue) => new HappyViewClient({ url: URL_BASE, fetch: serving(body).fetch });

		await expect(client({ shows: 'none' }).query('getShows', { uris: [] })).rejects.toThrow(/shows/);
		await expect(client({ total: 1 }).query('searchPerformers')).rejects.toThrow(/performers/);
		await expect(
			client({
				performers: [
					{
						profile: {
							uri: 'at://did:plc:dj/computer.localnetwork.profile/self',
							cid: 'nope',
							record: {},
							listing: 'at://did:plc:root/computer.localnetwork.listing.profile/did:plc:dj',
							genres: []
						}
					}
				],
				total: 1
			}).query('searchPerformers')
		).rejects.toThrow(/cid/);
	});

	it('reports HTTP failures with their status', async () => {
		const client = new HappyViewClient({
			url: URL_BASE,
			fetch: serving({ error: 'script_error', message: 'boom' }, 500).fetch
		});

		const failure = await client.query('getStats').catch((error: Error) => error);
		expect(failure).toBeInstanceOf(HappyViewError);
		expect(failure).toMatchObject({ status: 500, message: expect.stringContaining('boom') });
	});

	it('reports an unreachable HappyView as unavailable', async () => {
		const client = new HappyViewClient({
			url: URL_BASE,
			fetch: async () => {
				throw new TypeError('fetch failed');
			}
		});

		await expect(client.query('getStats')).rejects.toEqual(
			new HappyViewError(503, 'HappyView /xrpc/computer.localnetwork.directory.getStats: fetch failed', {
				name: 'getStats',
				params: []
			})
		);
	});

	it('reports a fetch that fails with something other than an Error by what it threw', async () => {
		const client = new HappyViewClient({ url: URL_BASE, fetch: () => Promise.reject('connection reset') });

		await expect(client.query('getStats')).rejects.toEqual(
			new HappyViewError(503, 'HappyView /xrpc/computer.localnetwork.directory.getStats: connection reset', {
				name: 'getStats',
				params: []
			})
		);
	});

	it('reports a fetch that rejects with a non-Error as unavailable, with no query for an admin call', async () => {
		const client = new HappyViewClient({
			url: URL_BASE,
			apiKey: 'hv_secret',
			fetch: () => Promise.reject('socket hang up')
		});

		await expect(client.scripts()).rejects.toEqual(new HappyViewError(503, 'HappyView /admin/scripts: socket hang up'));
	});

	it('signs admin calls with the API key and refuses them without one', async () => {
		const happyView = serving([]);
		await new HappyViewClient({ url: URL_BASE, apiKey: 'hv_secret', fetch: happyView.fetch }).scripts();
		expect(happyView.requests[0].headers.get('authorization')).toBe('Bearer hv_secret');

		await expect(new HappyViewClient({ url: URL_BASE, fetch: happyView.fetch }).scripts()).rejects.toThrow(
			/HAPPYVIEW_API_KEY/
		);
		expect(happyView.requests).toHaveLength(1);
	});

	it("sends admin calls through an admin's session, signed with its DPoP key, and directory queries without it", async () => {
		const happyView = serving([]);
		const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);

		const session = new HappyViewSession({
			did: 'did:plc:admin',
			dpopKey: await importJwk(await crypto.subtle.exportKey('jwk', pair.privateKey)),
			accessToken: 'session-token',
			clientKey: 'hvc_hpy',
			instanceUrl: URL_BASE,
			fetch: happyView.fetch
		});

		const client = new HappyViewClient({ url: URL_BASE, session, fetch: happyView.fetch });

		expect(client.admin).toBe(true);
		await client.putScript({ id: 'record.index:computer.localnetwork.show', body: 'export default {}' });
		await client.query('getShows', { uris: [] }).catch(() => undefined);

		const [admin, query] = happyView.requests;
		const proof = JSON.parse(Buffer.from(admin.headers.get('dpop')!.split('.')[1], 'base64url').toString());

		expect(admin.headers.get('authorization')).toBe('DPoP session-token');
		expect(proof).toMatchObject({ htm: 'POST', htu: `${URL_BASE}/admin/scripts` });
		expect(await admin.json()).toEqual({
			id: 'record.index:computer.localnetwork.show',
			body: 'export default {}',
			script_type: 'typescript'
		});
		expect([query.headers.get('authorization'), query.headers.get('dpop')]).toEqual([null, null]);
	});

	it('names its API client on directory queries, and only there', async () => {
		const happyView = serving([]);
		const client = { key: 'hvc_key', secret: 'hvs_secret' };
		const happyViewClient = new HappyViewClient({ url: URL_BASE, apiKey: 'hv_admin', client, fetch: happyView.fetch });

		await happyViewClient.query('getShows', { uris: [] }).catch(() => undefined);
		await happyViewClient.scripts();
		await new HappyViewClient({ url: URL_BASE, fetch: happyView.fetch })
			.query('getShows', { uris: [] })
			.catch(() => undefined);

		const sent = happyView.requests.map((request) => ({
			path: new URL(request.url).pathname,
			key: request.headers.get('x-client-key'),
			secret: request.headers.get('x-client-secret'),
			authorization: request.headers.get('authorization')
		}));

		expect(sent).toEqual([
			{
				path: '/xrpc/computer.localnetwork.directory.getShows',
				key: 'hvc_key',
				secret: 'hvs_secret',
				authorization: null
			},
			{ path: '/admin/scripts', key: null, secret: null, authorization: 'Bearer hv_admin' },
			{ path: '/xrpc/computer.localnetwork.directory.getShows', key: null, secret: null, authorization: null }
		]);
	});

	it('says whether HappyView answers', async () => {
		expect(await new HappyViewClient({ url: URL_BASE, fetch: serving({}).fetch }).health()).toBe(true);
		expect(await new HappyViewClient({ url: URL_BASE, fetch: serving({}, 503).fetch }).health()).toBe(false);

		const unreachable = new HappyViewClient({
			url: URL_BASE,
			fetch: () => Promise.reject(new TypeError('fetch failed'))
		});

		expect(await unreachable.health()).toBe(false);
	});

	it('re-reads any number of accounts in jobs of at most 500, and returns every job', async () => {
		const hv = new FakeHappyView('did:plc:root');
		const read: string[] = [];
		const asked: string[][] = [];

		hv.repo = (did) => {
			read.push(did);

			return [];
		};

		const client = new HappyViewClient({
			url: URL_BASE,
			apiKey: 'hv_test',
			fetch: async (input, init) => {
				const request = new Request(input, init);

				if (new URL(request.url).pathname === '/admin/backfill')
					asked.push(z.object({ dids: z.array(z.string()) }).parse(await request.clone().json()).dids);

				return hv.fetch(request);
			}
		});

		const dids = Array.from({ length: 1_001 }, (_, i) => `did:plc:account${i}`);
		const jobs = (await client.backfill(COLLECTION.djSet, dids)) ?? [];

		expect(asked.map((chunk) => chunk.length)).toEqual([500, 500, 1]);
		expect(read).toEqual(dids);
		expect(jobs).toHaveLength(3);
		expect(await Promise.all(jobs.map((job) => client.backfillStatus(job)))).toEqual([
			'completed',
			'completed',
			'completed'
		]);
		expect(await client.backfill(COLLECTION.djSet, [])).toEqual([]);
		expect(asked).toHaveLength(3);
	});

	it('answers null for a re-read of accounts HappyView refuses, since it backfills the collection as a whole', async () => {
		// The hosted instance's answer since HappyView 3.0.0-beta.43, as production logged it on 2026-12-19.
		const hosted = serving(
			{ error: 'computer.localnetwork.listing.profile is backfilled as a whole, not per account' },
			400
		);

		const client = new HappyViewClient({ url: URL_BASE, apiKey: 'hv_test', fetch: hosted.fetch });
		const dids = Array.from({ length: 501 }, (_, i) => `did:plc:account${i}`);

		expect(await client.backfill(COLLECTION.listingProfile, dids)).toBeNull();
		// The first refusal answers for the rest, which are of the same collection.
		expect(hosted.requests).toHaveLength(1);
	});

	it('still fails a re-read of accounts HappyView refuses for any other reason', async () => {
		const unindexed = serving({ error: 'computer.localnetwork.listing.profile is not indexed here' }, 400);
		const client = new HappyViewClient({ url: URL_BASE, apiKey: 'hv_test', fetch: unindexed.fetch });

		await expect(client.backfill(COLLECTION.listingProfile, ['did:plc:root'])).rejects.toMatchObject({ status: 400 });
	});

	it('saves dashboard scripts as TypeScript, and deletes scripts and lexicons by their escaped id', async () => {
		const happyView = serving({});
		const client = new HappyViewClient({ url: URL_BASE, apiKey: 'hv_test', fetch: happyView.fetch });

		await client.putScript({ id: 'record.index:app.bsky.graph.follow', body: 'export default () => undefined;' });
		await client.deleteScript('record.index:computer.localnetwork.show');
		await client.deleteLexicon('computer.localnetwork.show');

		const sent = await Promise.all(
			happyView.requests.map(async (request) => [request.method, new URL(request.url).pathname, await request.text()])
		);

		expect(sent).toEqual([
			[
				'POST',
				'/admin/scripts',
				JSON.stringify({
					id: 'record.index:app.bsky.graph.follow',
					body: 'export default () => undefined;',
					script_type: 'typescript'
				})
			],
			['DELETE', '/admin/scripts/record.index%3Acomputer.localnetwork.show', ''],
			['DELETE', '/admin/lexicons/computer.localnetwork.show', '']
		]);
	});
});

describe("HappyViewClient's health reads", () => {
	const admin = (body: JsonValue, status = 200) => {
		const happyView = serving(body, status);

		return { ...happyView, client: new HappyViewClient({ url: URL_BASE, apiKey: 'hv_admin', fetch: happyView.fetch }) };
	};

	it('reads whether Jetstream is connected and how far behind it is, as HappyView reports it', async () => {
		const { client, requests } = admin({
			protocol: 'v2',
			host: 'jetstream1.us-east.bsky.network',
			connected: true,
			compression: true,
			applied_seq: 27_293_468_903,
			lag_ms: 956,
			idle_ms: 781,
			worker_queue_depths: [0, 0],
			worker_busy_since_ms: [null, null]
		});

		expect(await client.jetstreamStatus()).toEqual({ connected: true, lagMs: 956 });
		expect(requests[0].url).toBe(`${URL_BASE}/admin/jetstream/status`);
		expect(requests[0].headers.get('authorization')).toBe('Bearer hv_admin');
	});

	it('reads how many dead letters HappyView holds', async () => {
		const { client, requests } = admin({ count: 3 });

		expect(await client.deadLetterCount()).toBe(3);
		expect(requests[0].url).toBe(`${URL_BASE}/admin/dead-letters/count`);
	});

	it('sums every outcome but ok as failures, busiest trigger first', async () => {
		const script = (trigger: string, runs: number, outcomes: Record<string, number>, p95: number) => ({
			trigger,
			kind: 'xrpc_query',
			layer: 'dashboard',
			runs,
			outcomes,
			wall_ms: { max: p95 * 2, mean: p95 / 2, p50: p95 / 3, p95, p99: p95 },
			instructions_mean: 500
		});

		const { client, requests } = admin({
			enabled: true,
			overflow: 0,
			window: '24h',
			scripts: [
				script('xrpc.query:computer.localnetwork.probe.sql', 17, { ok: 17 }, 71.577),
				script('record:computer.localnetwork.listing', 40, { ok: 36, trap: 2, error: 1, timeout: 1 }, 12.5)
			]
		});

		expect(await client.scriptMetrics('24h')).toEqual({
			enabled: true,
			scripts: [
				{ trigger: 'record:computer.localnetwork.listing', runs: 40, failures: 4, p95Ms: 12.5 },
				{ trigger: 'xrpc.query:computer.localnetwork.probe.sql', runs: 17, failures: 0, p95Ms: 71.577 }
			]
		});
		expect(requests[0].url).toBe(`${URL_BASE}/admin/metrics/scripts?window=24h`);
	});

	it('says when script metrics are off', async () => {
		expect(await admin({ enabled: false, scripts: [], window: '24h' }).client.scriptMetrics('24h')).toEqual({
			enabled: false,
			scripts: []
		});
	});

	it("reports a key without the read's permission as a HappyView error", async () => {
		const { client } = admin({ error: 'forbidden' }, 403);

		const reads = [() => client.jetstreamStatus(), () => client.deadLetterCount(), () => client.scriptMetrics('24h')];

		for (const read of reads) {
			const failure = await read().catch((error: Error) => error);

			expect(failure).toBeInstanceOf(HappyViewError);
			expect(failure).toMatchObject({ status: 403 });
		}
	});
});
