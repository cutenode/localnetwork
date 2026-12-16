import { cidForLex } from '@atproto/lex-cbor';
import { jsonToLex } from '@atproto/lex-json';
import { beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { CALENDAR_EVENT, COLLECTION, DIRECTORY } from '#lib/nsid.ts';
import { ADDRESS } from '#lib/places.ts';
import type { JsonRecord } from '../../src/lib/server/atproto/repo-client.ts';
import { HappyViewClient } from '../../src/lib/server/happyview/client.ts';
import { FOLLOWS } from '../../src/lib/server/happyview/refresh.ts';
import { FakeHappyView, type RecordEvent } from '../../src/lib/server/testing/happyview.ts';
import { compare, type ParityCase, parityCases, syncLikeTheApp } from './happyview-parity.ts';
import { PROJECT, projectHandlers } from './happyview-project.ts';

const ROOT = 'did:plc:root';

const DJ = 'did:plc:dj';

/** Someone who follows the DJ, whom nothing else lists. */
const FAN = 'did:plc:fan';

const { collections, queries } = projectHandlers(PROJECT);

const createdAt = '2026-01-01T00:00:00.000Z';

async function event(did: string, collection: string, rkey: string, record: JsonRecord): Promise<RecordEvent> {
	return { did, collection, rkey, cid: (await cidForLex(jsonToLex(record))).toString(), record };
}

/** The DJ's performer URI: their profile. */
const DJ_PERFORMER = `at://${DJ}/${COLLECTION.profile}/self`;

const BERLIN = { $type: ADDRESS, locality: 'Berlin', country: 'DE' };

/**
 * A DJ the root lists, with their profile, the root's calendar event, and the DJ's stats, a set and a show with its
 * event: what each test's old instance holds, so every query has something to ask about.
 */
const records = await Promise.all([
	event(DJ, COLLECTION.profile, 'self', {
		basics: { name: 'Neon Tide', location: BERLIN },
		performer: { genres: ['techno'] },
		createdAt,
		updatedAt: createdAt
	}),
	event(ROOT, COLLECTION.listingProfile, DJ, { subject: DJ, createdAt }),
	event(ROOT, CALENDAR_EVENT, '3kevent0001', { name: 'Night Shift', createdAt }),
	event(DJ, COLLECTION.djProfile, 'self', {
		generatedAt: createdAt,
		tempo: { low: 120, high: 132, median: 126 },
		genres: [{ name: 'techno', share: 40 }]
	}),
	event(DJ, COLLECTION.djSet, '3kset00000001', {
		date: '2026-01-01',
		tracks: [{ trackName: 'One', artist: 'A' }],
		createdAt
	}),
	event(DJ, CALENDAR_EVENT, '3kshow0000001', {
		name: 'Night Shift live',
		startsAt: '2099-01-01T20:00:00.000Z',
		locations: [{ $type: 'community.lexicon.location.geo', latitude: '52.52', longitude: '13.405' }],
		createdAt
	}),
	event(DJ, COLLECTION.show, '3kshow0000001', {
		performer: DJ_PERFORMER,
		event: { uri: `at://${DJ}/${CALENDAR_EVENT}/3kshow0000001`, cid: 'bafyreievent' },
		createdAt
	}),
	// And a fan's follow of the DJ, which only a re-read of every account that follows anyone brings back.
	event(FAN, COLLECTION.follow, '3kfollow00001', { subject: DJ_PERFORMER, createdAt })
]);

/** The accounts holding records of `collection`, as the relay lists them. */
const relay = (collection: string) => [
	...new Set(records.filter((record) => record.collection === collection).map((record) => record.did))
];

/** A HappyView that has already indexed `records`. */
async function indexed(): Promise<FakeHappyView> {
	const hv = new FakeHappyView(ROOT);

	for (const record of records) await hv.ingest(record);

	return hv;
}

/** A new HappyView that has indexed nothing, whose backfills read `records` from their accounts' repos. */
function unsynced(): FakeHappyView {
	const hv = new FakeHappyView(ROOT);

	hv.repo = (did, collection) => records.filter((record) => record.did === did && record.collection === collection);
	hv.relay = relay;

	return hv;
}

/** The app's client for `hv`, with an admin key for the backfills a sync asks for. */
const client = (hv: Pick<FakeHappyView, 'fetch'>) =>
	new HappyViewClient({ url: 'http://happyview.test', apiKey: 'hv_test', fetch: hv.fetch });

/**
 * `hv`, answering a query it has answered before with the same answer instead of running it again. For the old
 * instance, which no test changes and every comparison asks the same queries: running them again was half the work.
 */
function remembered(hv: FakeHappyView): Pick<FakeHappyView, 'fetch'> {
	const answers = new Map<string, Promise<Response>>();

	return {
		fetch: async (input, init) => {
			const request = new Request(input, init);

			if (request.method !== 'GET') return hv.fetch(request);
			const answer = answers.get(request.url) ?? hv.fetch(request);
			answers.set(request.url, answer);

			return (await answer).clone();
		}
	};
}

describe('happyview parity', () => {
	/** The old instance and what to ask it, which no test changes, so they're made once for every test. */
	let old: HappyViewClient;
	let cases: ParityCase[];

	beforeAll(async () => {
		old = client(remembered(await indexed()));
		cases = await parityCases(old, ROOT, collections);
	});

	it('asks about every listed DJ and every record the old instance knows, and finds no difference in a copy', async () => {
		expect(cases).toEqual(
			expect.arrayContaining([
				{ name: 'getStats', params: {} },
				{ name: 'getFollowStatus', params: { subject: DJ_PERFORMER } },
				{ name: 'listShows', params: { performers: [DJ_PERFORMER], limit: 100 } },
				{ name: 'listRecords', params: { actor: DJ, collection: COLLECTION.djProfile, limit: 100 } },
				{ name: 'getRecords', params: { uris: expect.arrayContaining([`at://${DJ}/${COLLECTION.djProfile}/self`]) } }
			])
		);
		expect(await compare(cases, old, client(await indexed()))).toEqual([]);
	});

	it('asks every query the HappyView project serves from its records', () => {
		const asked = cases.map(({ name }): string => DIRECTORY[name]);

		// listProofs asks a PDS, so two instances have nothing of their own to differ by.
		expect(new Set([...asked, DIRECTORY.listProofs])).toEqual(new Set(queries));
	});

	// Comparing every query is all CPU (the query scripts on Postgres), so the comparisons before and after a sync are
	// tests of their own: together they took 10.4 s on a busy Mac, past the 5 s timeout (LOC-1528).
	it('reports what a new instance lacks before it syncs', async () => {
		const before = await compare(cases, old, client(unsynced()));

		expect(before.map(({ name }) => name)).toEqual(
			expect.arrayContaining(['getStats', 'searchPerformers', 'listShows', 'listRecords', 'getFollowStatus'])
		);
		expect(before[0].diff).toContain('Expected values to be strictly deep-equal');
	});

	it('finds nothing lacking once a new instance syncs the way the app does', async () => {
		const next = client(unsynced());

		const statuses = await syncLikeTheApp(next, { rootDid: ROOT, waitMs: 1_000 });
		expect(Object.keys(statuses)).toEqual(['completed']);
		expect(await compare(cases, old, next)).toEqual([]);
	});

	it('asks for the follows once every other re-read has finished, since a follow is kept only after what it follows', async () => {
		const fresh = unsynced();
		/** Each re-read as HappyView was asked for it and as it finished, in order. */
		const steps: { step: 'asked' | 'finished'; collection: string }[] = [];

		const next = client({
			fetch: async (input, init) => {
				const request = new Request(input, init);

				if (new URL(request.url).pathname !== '/admin/backfill') return fresh.fetch(request);
				const { collection } = z.object({ collection: z.string() }).parse(await request.clone().json());
				steps.push({ step: 'asked', collection });
				const response = await fresh.fetch(request);
				steps.push({ step: 'finished', collection });

				return response;
			}
		});

		await syncLikeTheApp(next, { rootDid: ROOT, waitMs: 1_000 });
		const firstFollow = steps.findIndex(({ step, collection }) => step === 'asked' && FOLLOWS.has(collection));
		const lastOther = steps.findLastIndex(({ step, collection }) => step === 'finished' && !FOLLOWS.has(collection));

		expect(steps.filter(({ step, collection }) => step === 'asked' && FOLLOWS.has(collection))).toHaveLength(2);
		expect(firstFollow).toBeGreaterThan(lastOther);
	});

	it('counts a re-read that fails, and a query that fails on one side only, as results rather than stopping', async () => {
		const fresh = new FakeHappyView(ROOT);

		fresh.repo = (did, collection) => {
			if (did === DJ) throw new Error('PDS unreachable');

			return records.filter((record) => record.did === did && record.collection === collection);
		};

		const statuses = await syncLikeTheApp(client(fresh), { rootDid: ROOT, waitMs: 1_000 });
		expect(Object.keys(statuses).some((status) => status.startsWith('error: '))).toBe(true);

		const down = new HappyViewClient({ url: 'http://down.test', fetch: async () => new Response('', { status: 502 }) });
		const [mismatch] = await compare([{ name: 'getStats', params: {} }], old, down);
		expect(mismatch.diff).toContain('HTTP 502');
	});
});
