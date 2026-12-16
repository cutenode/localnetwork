// The directory queries match and sort names in any case, in any script, not only A to Z.
import { cidForLex } from '@atproto/lex-cbor';
import { type JsonObject, jsonToLex } from '@atproto/lex-json';
import { describe, expect, it } from 'vitest';
import { COLLECTION, DIRECTORY } from '#lib/nsid.ts';
import { lexicons } from '../atproto/lexicons';
import { FakeHappyView } from '../testing/happyview';
import type { DirectoryOutputs } from './client';

const ROOT = 'did:plc:root';

/** Calls a directory query the way an XRPC client does, and checks the answer against the query's lexicon. */
async function query<T>(hv: FakeHappyView, name: keyof typeof DIRECTORY, params: Record<string, string> = {}) {
	const response = await hv.fetch(`http://happyview.test/xrpc/${DIRECTORY[name]}?${new URLSearchParams(params)}`);
	const body: unknown = await response.json();
	expect({ status: response.status, body }).toMatchObject({ status: 200 });
	lexicons.assertValidXrpcOutput(DIRECTORY[name], body);

	// SAFETY: assertValidXrpcOutput just checked `body` against the query's lexicon, which each caller's T mirrors.
	return body as T;
}

/** Delivers a record like Jetstream would, with its CID worked out like a PDS does. */
async function ingest(hv: FakeHappyView, did: string, collection: string, rkey: string, record: JsonObject) {
	const value = { $type: collection, ...record };
	await hv.ingest({ did, collection, rkey, cid: (await cidForLex(jsonToLex(value))).toString(), record: value });
}

/** Delivers `did`'s profile as a DJ named `name` in `city`, and the root's listing of it. */
async function listDj(hv: FakeHappyView, did: string, name: string, city = 'Berlin', country = 'DE') {
	await ingest(hv, did, COLLECTION.profile, 'self', {
		basics: { name, location: { $type: 'community.lexicon.location.address', locality: city, country } },
		performer: {},
		createdAt: '2026-01-01T00:00:00.000Z',
		updatedAt: '2026-01-01T00:00:00.000Z'
	});
	await ingest(hv, ROOT, COLLECTION.listingProfile, did, { subject: did, createdAt: '2026-01-01T00:00:00.000Z' });
}

let played = 0;

/** Delivers a set `did` played in `city`, a day after the last, with one track. */
async function publishSet(hv: FakeHappyView, did: string, city: string, trackName: string) {
	played += 1;
	await ingest(hv, did, COLLECTION.djSet, `3s${String(played).padStart(11, '0')}`, {
		date: new Date(Date.UTC(2026, 0, played)).toISOString().slice(0, 10),
		location: { $type: 'community.lexicon.location.address', country: 'DE', locality: city },
		tracks: [{ trackName, artist: 'Z' }],
		createdAt: '2026-10-01T00:00:00.000Z'
	});
}

type Charts = DirectoryOutputs['getCharts'];

type Stats = DirectoryOutputs['getStats'];

type Performers = { performers: { profile: { record: { basics: { name: string } } } }[] };

describe('getCharts', () => {
	it('matches and groups a city in any case, in any script', async () => {
		const hv = new FakeHappyView(ROOT);
		const djs = ['did:plc:a', 'did:plc:b', 'did:plc:c'];

		const cities = {
			Isar: ['MÜNCHEN', 'München', 'münchen'],
			Bosphorus: ['İstanbul', 'ISTANBUL', 'istanbul'],
			Agora: ['ΑΘΉΝΑ', 'Αθήνα', 'αθήνα']
		};

		for (const [i, did] of djs.entries()) {
			await listDj(hv, did, `DJ ${i}`);

			for (const [track, spellings] of Object.entries(cities)) await publishSet(hv, did, spellings[i]!, track);
		}

		const titles = async (city: string) =>
			(await query<Charts>(hv, 'getCharts', { city, country: 'DE' })).tracks.map((track) => track.title);

		expect(await titles('münchen')).toEqual(['Isar']);
		expect(await titles('Istanbul')).toEqual(['Bosphorus']);
		expect(await titles('ΑΘΉΝΑ')).toEqual(['Agora']);
		expect((await query<Charts>(hv, 'getCharts')).places).toEqual([
			{ city: 'ISTANBUL', country: 'DE', count: 3 },
			{ city: 'MÜNCHEN', country: 'DE', count: 3 },
			{ city: 'ΑΘΉΝΑ', country: 'DE', count: 3 }
		]);
	});
});

describe('getStats', () => {
	it('lists equally common cities by name in any case, in any script', async () => {
		const hv = new FakeHappyView(ROOT);
		await listDj(hv, 'did:plc:a', 'Ada', 'Évry', 'FR');
		await listDj(hv, 'did:plc:b', 'Bea', 'évian', 'FR');

		expect((await query<Stats>(hv, 'getStats')).cities).toEqual([
			{ city: 'évian', country: 'FR', count: 1 },
			{ city: 'Évry', country: 'FR', count: 1 }
		]);
	});
});

describe('searchPerformers', () => {
	it('sorts by name in any case, in any script', async () => {
		const hv = new FakeHappyView(ROOT);
		await listDj(hv, 'did:plc:oz', 'Öz');
		await listDj(hv, 'did:plc:or', 'ör');

		const { performers } = await query<Performers>(hv, 'searchPerformers', { sort: 'name' });
		expect(performers.map((found) => found.profile.record.basics.name)).toEqual(['ör', 'Öz']);
	});
});
