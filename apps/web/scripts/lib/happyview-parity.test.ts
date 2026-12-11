import { cidForLex } from '@atproto/lex-cbor';
import { jsonToLex } from '@atproto/lex-json';
import { beforeAll, describe, expect, it } from 'vitest';
import { CALENDAR_EVENT, COLLECTION, DIRECTORY } from '#lib/nsid.ts';
import type { JsonRecord } from '../../src/lib/server/atproto/repo-client.ts';
import { HappyViewClient } from '../../src/lib/server/happyview/client.ts';
import { FakeHappyView, type RecordEvent } from '../../src/lib/server/testing/happyview.ts';
import { compare, type ParityCase, parityCases, syncLikeTheApp } from './happyview-parity.ts';
import { PROJECT, projectHandlers } from './happyview-project.ts';

const ROOT = 'did:plc:root';

const DJ = 'did:plc:dj';

const { collections, queries } = projectHandlers(PROJECT);

const createdAt = '2026-01-01T00:00:00.000Z';

async function event(did: string, collection: string, rkey: string, record: JsonRecord): Promise<RecordEvent> {
	return { did, collection, rkey, cid: (await cidForLex(jsonToLex(record))).toString(), record };
}

/** The DJ's performer URI: their profile. */
const DJ_PERFORMER = `at://${DJ}/${COLLECTION.profile}/self`;

/**
 * The root's project, which the DJ manages, the DJ's profile and the root's listing of it, the root's calendar event,
 * and the DJ's stats, a set and a show: what each test's old instance holds, so every query has something to ask about.
 */
const records = await Promise.all([
	event(ROOT, COLLECTION.project, '3kproject0001', {
		slug: 'night-shift',
		profile: {
			name: 'Night Shift',
			kind: 'solo',
			genres: ['techno'],
			location: { city: 'Berlin', country: 'DE', latE6: 52_520_000, lngE6: 13_405_000 }
		},
		managers: [DJ],
		status: 'active',
		revision: 1,
		createdBy: ROOT,
		createdAt,
		updatedAt: createdAt
	}),
	event(DJ, COLLECTION.profile, 'self', {
		basics: { name: 'Neon Tide', location: { city: 'Berlin', country: 'DE', latE6: 52_520_000, lngE6: 13_405_000 } },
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
	event(DJ, COLLECTION.show, '3kshow0000001', {
		performer: DJ_PERFORMER,
		event: { uri: `at://${DJ}/${CALENDAR_EVENT}/3kshow0000001`, cid: 'bafyreievent' },
		name: 'Night Shift live',
		startsAt: '2099-01-01T20:00:00.000Z',
		location: { city: 'Berlin', country: 'DE', latE6: 52_520_000, lngE6: 13_405_000 },
		createdAt
	})
]);

/** A HappyView that has already indexed `records`. */
async function indexed(): Promise<FakeHappyView> {
	const hv = new FakeHappyView(ROOT);

	for (const record of records) await hv.ingest(record);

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

	it('asks about every project, manager and record the old instance knows, and finds no difference in a copy', async () => {
		expect(cases).toEqual(
			expect.arrayContaining([
				{ name: 'getStats', params: {} },
				{ name: 'getProject', params: { uri: `at://${ROOT}/${COLLECTION.project}/3kproject0001`, counts: true } },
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

	it('reports what a new instance lacks until it syncs the way the app does', async () => {
		const fresh = new FakeHappyView(ROOT);

		fresh.repo = (did, collection) =>
			records.filter((record) => record.did === did && record.collection === collection);

		const next = client(fresh);

		const before = await compare(cases, old, next);
		expect(before.map(({ name }) => name)).toEqual(expect.arrayContaining(['getStats', 'getProject', 'listRecords']));
		expect(before[0].diff).toContain('Expected values to be strictly deep-equal');

		const statuses = await syncLikeTheApp(next, { rootDid: ROOT, waitMs: 1_000 });
		expect(Object.keys(statuses)).toEqual(['completed']);
		expect(await compare(cases, old, next)).toEqual([]);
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
