import { cidForLex } from '@atproto/lex-cbor';
import { type JsonObject, jsonToLex } from '@atproto/lex-json';
import { describe, expect, it } from 'vitest';
import { COLLECTION, DIRECTORY } from '#lib/nsid.ts';
import { DEMO_DJ_PROFILE, DEMO_DJ_SETS } from '../../../../scripts/seed-data.ts';
import { HappyViewClient } from '../happyview/client';
import { IndexedRepo } from '../happyview/indexed';
import { silentLogger } from '../logger';
import { FakeHappyView } from '../testing/happyview';
import { DjService } from './dj';

const DJ = 'did:plc:dj';

const OTHER = 'did:plc:other';

type DemoSet = (typeof DEMO_DJ_SETS)[number];

/**
 * A HappyView that has `records` of each account, as Jetstream would have brought them (`playlists` by record key,
 * each delivered in turn), and counts the queries.
 */
async function happyView(
	records: Record<
		string,
		{
			profile?: Partial<typeof DEMO_DJ_PROFILE>;
			sets?: DemoSet[];
			picks?: JsonObject;
			playlists?: [string, JsonObject][];
		}
	>,
	down = false
) {
	const hv = new FakeHappyView('did:plc:root');
	const calls: string[] = [];

	const ingest = async (
		did: string,
		collection: string,
		rkey: string,
		value: Partial<typeof DEMO_DJ_PROFILE> | DemoSet | JsonObject
	) => {
		const record: JsonObject = JSON.parse(JSON.stringify({ $type: collection, ...value }));
		await hv.ingest({ did, collection, rkey, cid: (await cidForLex(jsonToLex(record))).toString(), record });
	};

	for (const [did, { profile, sets = [], picks, playlists = [] }] of Object.entries(records)) {
		if (profile) await ingest(did, COLLECTION.djProfile, 'self', profile);

		if (picks) await ingest(did, COLLECTION.djPicks, 'self', picks);

		for (const [rkey, playlist] of playlists) await ingest(did, COLLECTION.djPlaylist, rkey, playlist);

		for (const [i, set] of sets.entries())
			await ingest(did, COLLECTION.djSet, `3set${String(i).padStart(9, '0')}`, set);
	}

	const directory = new HappyViewClient({
		url: 'http://happyview.test',
		fetch: async (input, init) => {
			const request = new Request(input, init);
			calls.push(new URL(request.url).pathname);

			return down ? new Response('busy', { status: 503 }) : hv.fetch(request);
		}
	});

	return { repo: new IndexedRepo(directory, silentLogger), calls };
}

describe('DjService', () => {
	it("reads an account's stats and its sets, newest first, with each set's tracklist", async () => {
		const { repo } = await happyView({ [DJ]: { profile: DEMO_DJ_PROFILE, sets: DEMO_DJ_SETS.toReversed() } });
		const service = new DjService(repo, silentLogger);

		const [activity] = await service.activity([{ did: DJ, handle: 'neon.test' }]);

		expect(activity.profile?.era?.medianYear).toBe(2021);
		// The demo sets are listed newest first, and played some days before today.
		expect(activity.sets.map((set) => set.date)).toEqual(DEMO_DJ_SETS.map((set) => set.date));
		expect(activity.sets[0].tracks).toHaveLength(DEMO_DJ_SETS[0].tracks.length);
		expect(activity.sets[0].tracks[0]).toMatchObject({ bpmCentis: expect.any(Number), key: expect.any(String) });
		expect(activity.handle).toBe('neon.test');
	});

	it('reads Picks and shared playlists, newest first, with a hidden track, one shared again and one with no name', async () => {
		const named = { trackName: 'Night Bus', artist: 'Ferrule' };
		const hidden = { trackName: 'Unreleased Dub', artist: 'Ferrule', unidentified: true };
		const playlist = (name: string, createdAt: string, tracks: JsonObject[] = [named]) => ({ name, tracks, createdAt });

		const { repo } = await happyView({
			[DJ]: {
				picks: { tracks: [named, hidden], updatedAt: '2026-10-02T00:00:00Z' },
				playlists: [
					['3kold', playlist('Warm-up', '2026-09-01T00:00:00Z')],
					['3knew', playlist('Closing', '2026-10-01T00:00:00Z')],
					['3kold', playlist('Warm-up, longer', '2026-09-01T00:00:00Z', [named, hidden])],
					['3kempty', playlist('Nothing yet', '2026-10-03T00:00:00Z', [])],
					['3knameless', { tracks: [named], createdAt: '2026-10-04T00:00:00Z' }]
				]
			}
		});

		const [activity] = await new DjService(repo, silentLogger).activity([{ did: DJ, handle: null }]);

		expect(activity.picks?.tracks).toEqual([named, { unidentified: true }]);
		expect(activity.playlists.map((entry) => [entry.name, entry.tracks])).toEqual([
			['Closing', [named]],
			['Warm-up, longer', [named, { unidentified: true }]]
		]);
	});

	it('reads Picks with no tracks or that do not parse as none, keeping an account with only those out', async () => {
		const { repo } = await happyView({
			[DJ]: { picks: { tracks: [], updatedAt: '2026-10-02T00:00:00Z' } },
			[OTHER]: { picks: { tracks: [{ bpmCentis: 'fast' }], updatedAt: '2026-10-02T00:00:00Z' } }
		});

		expect(
			await new DjService(repo, silentLogger).activity([
				{ did: DJ, handle: null },
				{ did: OTHER, handle: null }
			])
		).toEqual([]);
	});

	it('leaves out accounts with nothing on file and skips sets that do not parse', async () => {
		const { repo } = await happyView({
			[DJ]: { sets: [DEMO_DJ_SETS[0], { ...DEMO_DJ_SETS[1], tracks: [{ bpmCentis: 'fast' }] }] }
		});

		const service = new DjService(repo, silentLogger);

		const activity = await service.activity([
			{ did: DJ, handle: null },
			{ did: OTHER, handle: null }
		]);

		expect(activity).toHaveLength(1);
		expect(activity[0].profile).toBeNull();
		expect(activity[0].sets).toHaveLength(1);
	});

	it("reads stats that don't parse as none, keeping the account's sets", async () => {
		const { generatedAt: _generatedAt, ...profile } = DEMO_DJ_PROFILE;
		const { repo } = await happyView({ [DJ]: { profile, sets: [DEMO_DJ_SETS[0]] } });

		const [activity] = await new DjService(repo, silentLogger).activity([{ did: DJ, handle: null }]);

		expect(activity.profile).toBeNull();
		expect(activity.sets).toHaveLength(1);
	});

	it('keeps only the 200 accounts read most recently in memory', async () => {
		// Nothing on file: through the stand-in HappyView, each account's read would run a query script of its own.
		const repo = { getRecords: async () => new Map(), listRecords: async () => ({ records: [] }) };
		const service = new DjService(repo, silentLogger);
		const accounts = Array.from({ length: 201 }, (_, i) => ({ did: `did:plc:dj${i}`, handle: null }));

		await service.activity(accounts);
		expect(service.fresh(accounts.slice(1))).toEqual([]);
		expect(service.fresh(accounts.slice(0, 1))).toBeUndefined();
	});

	it('treats a HappyView that is down as nothing on file', async () => {
		const service = new DjService((await happyView({}, true)).repo, silentLogger);

		expect(await service.activity([{ did: DJ, handle: null }])).toEqual([]);
	});

	it("asks for every account's stats in one lookup, and again only after a few minutes", async () => {
		const { repo, calls } = await happyView({ [DJ]: { profile: DEMO_DJ_PROFILE }, [OTHER]: { sets: DEMO_DJ_SETS } });
		let now = 0;
		const service = new DjService(repo, silentLogger, () => now);
		const lookups = () => calls.filter((path) => path === `/xrpc/${DIRECTORY.getRecords}`).length;

		const accounts = [
			{ did: DJ, handle: null },
			{ did: OTHER, handle: null }
		];

		expect((await service.activity(accounts)).map((entry) => entry.did)).toEqual([DJ, OTHER]);
		expect(lookups()).toBe(1);
		// One lookup, then each account's sets and playlists.
		expect(calls).toHaveLength(5);

		now = 60_000;
		await service.activity([{ did: DJ, handle: 'renamed.test' }]);
		expect(calls).toHaveLength(5);

		now = 6 * 60_000;
		await service.activity(accounts);
		expect(lookups()).toBe(2);
		expect(calls).toHaveLength(10);
	});

	it('hands over records without waiting only while every account is fresh in the cache', async () => {
		const { repo } = await happyView({ [DJ]: { profile: DEMO_DJ_PROFILE } });
		let now = 0;
		const service = new DjService(repo, silentLogger, () => now);

		const accounts = [
			{ did: DJ, handle: 'neon.test' },
			{ did: OTHER, handle: null }
		];

		expect(service.fresh([])).toEqual([]);
		expect(service.fresh(accounts)).toBeUndefined();

		await service.activity(accounts);
		expect(service.fresh(accounts)?.map((entry) => entry.handle)).toEqual(['neon.test']);
		expect(service.fresh([...accounts, { did: 'did:plc:new', handle: null }])).toBeUndefined();

		now = 6 * 60_000;
		expect(service.fresh(accounts)).toBeUndefined();
	});
});
