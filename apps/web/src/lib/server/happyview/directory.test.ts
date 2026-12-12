import { cidForLex } from '@atproto/lex-cbor';
import { type JsonObject, jsonToLex } from '@atproto/lex-json';
import { parseLexiconDoc } from '@atproto/lexicon';
import { describe, expect, it } from 'vitest';
import { BSKY_PROFILE, CALENDAR_EVENT, CALENDAR_RSVP, COLLECTION, DIRECTORY } from '#lib/nsid.ts';
import { KNOWN_GENRES } from '#lib/taxonomy/genres.ts';
import type { DjSetView, ProjectRecord, StrongRef } from '#lib/types.ts';
import { lexicons } from '../atproto/lexicons';
import { FakeHappyView } from '../testing/happyview';
import type { DirectoryMatch, DirectoryOutputs, DirectoryProject } from './client';

const ROOT = 'did:plc:root';

const BERLIN = { latE6: 52_520_000, lngE6: 13_405_000 };

const POTSDAM = { latE6: 52_390_600, lngE6: 13_064_500 };

const MUNICH = { latE6: 48_135_100, lngE6: 11_582_000 };

const HAMBURG = { latE6: 53_551_000, lngE6: 9_993_000 };

/** A performer the directory found, a listed DJ, with the fields of their profile the tests read typed. */
type Found = {
	profile: {
		uri: string;
		cid: string;
		record: { basics: { name: string } } & JsonObject;
		listing: string;
		genres: string[];
		distanceM?: number;
	};
};

type Match = Omit<DirectoryMatch, 'performer'> & { performer: Found };

type PerformerPage = Omit<DirectoryOutputs['searchPerformers'], 'performers'> & { performers: Found[] };

/** A project as the directory serves it, with its record typed so tests can read its fields. */
type View = Omit<DirectoryProject, 'record'> & { record: ProjectRecord };

type Page = Omit<DirectoryOutputs['searchProjects'], 'projects'> & { projects: View[] };

type Params = Record<string, string | number | boolean | string[]>;

/** Calls a directory query the way an XRPC client does. */
function call(hv: FakeHappyView, name: keyof typeof DIRECTORY, params: Params = {}): Promise<Response> {
	const search = Object.entries(params)
		.flatMap(([key, value]) => [value].flat().map((item) => `${key}=${encodeURIComponent(item)}`))
		.join('&');

	return hv.fetch(`http://happyview.test/xrpc/${DIRECTORY[name]}?${search}`);
}

/** Calls a directory query, and checks the answer against the query's lexicon. */
async function query<T>(hv: FakeHappyView, name: keyof typeof DIRECTORY, params: Params = {}): Promise<T> {
	const response = await call(hv, name, params);
	const body: unknown = await response.json();
	expect({ status: response.status, body }).toMatchObject({ status: 200 });
	lexicons.assertValidXrpcOutput(DIRECTORY[name], body);

	// SAFETY: assertValidXrpcOutput just checked `body` against the query's lexicon, which each caller's T mirrors.
	return body as T;
}

/** A found performer's name: their profile's. */
const nameOf = (found: Found) => found.profile.record.basics.name;

/** How far a found performer is in metres, when the search had a place and they have coordinates. */
const distanceOf = (found: Found) => found.profile.distanceM;

const performerNames = (page: PerformerPage) => page.performers.map(nameOf);

/** A DJ's performer URI: their profile. */
const profileOf = (did: string) => `at://${did}/${COLLECTION.profile}/self`;

/** The DID of the repo an at:// URI names. */
const didOf = (uri: string) => uri.slice('at://'.length).split('/')[0];

/** Delivers any record like Jetstream would, with its CID worked out like a PDS does. Returns its URI and CID. */
async function ingest(hv: FakeHappyView, did: string, collection: string, rkey: string, record: JsonObject) {
	const value = { $type: collection, ...record };
	const cid = (await cidForLex(jsonToLex(value))).toString();
	await hv.ingest({ did, collection, rkey, cid, record: value });

	return { uri: `at://${did}/${collection}/${rkey}`, cid };
}

/** Deletes a record like Jetstream would. */
const remove = (hv: FakeHappyView, uri: string) => {
	const [did, collection, rkey] = uri.slice('at://'.length).split('/');

	return hv.ingest({ did, collection, rkey, cid: '', record: null });
};

let listings = 0;

type ListingOptions = { people?: string[]; did?: string; rkey?: string; record?: JsonObject };

/**
 * Delivers a listing of `kind` (an act, party or venue) named `name` the way the root writes one, numbered after the
 * last, with `people` as its public members and `record` over the record's own. An act's carries the form and sections
 * its page shows, none of which makes it a performer the directory lists. Returns its URI.
 */
async function listListing(hv: FakeHappyView, kind: string, name: string, options: ListingOptions = {}) {
	listings += 1;
	const { rkey = `3a${String(listings).padStart(11, '0')}`, did = ROOT, people = [], record = {} } = options;
	const location = { city: 'Berlin', country: 'DE', ...BERLIN };

	return (
		await ingest(hv, did, COLLECTION.listing, rkey, {
			kind,
			name,
			people: people.map((person) => ({ did: person, role: 'member' })),
			...(kind === 'act' && {
				fields: { form: 'duo', basics: { name, location }, performer: { genres: ['techno'] } }
			}),
			updatedAt: '2026-01-01T00:00:00.000Z',
			...record
		})
	).uri;
}

/** A valid profile record named `name`, in Berlin, with `sections` (the performer section on by default). */
function profileRecord(name: string, sections: JsonObject = { performer: {} }, basics: JsonObject = {}): JsonObject {
	return {
		basics: { name, location: { city: 'Berlin', country: 'DE', ...BERLIN }, ...basics },
		...sections,
		createdAt: '2026-01-01T00:00:00.000Z',
		updatedAt: '2026-01-01T00:00:00.000Z'
	};
}

/**
 * Delivers `did`'s profile, and the root's listing of it, made at `listedAt` (by default a minute after the last one
 * listed, early in 2026). Returns the listing's URI.
 */
async function listDj(
	hv: FakeHappyView,
	did: string,
	name: string,
	sections?: JsonObject,
	basics?: JsonObject,
	listedAt?: string
) {
	await ingest(hv, did, COLLECTION.profile, 'self', profileRecord(name, sections, basics));
	listings += 1;
	const createdAt = listedAt ?? new Date(Date.UTC(2026, 0, 1) + listings * 60_000).toISOString();

	return (await ingest(hv, ROOT, COLLECTION.listingProfile, did, { subject: did, createdAt })).uri;
}

/** A listed DJ for each of `names` (did:plc:<name>), so each counts as a DJ of their own. */
async function listDjs(hv: FakeHappyView, ...names: string[]) {
	for (const name of names) await listDj(hv, `did:plc:${name}`, name.toUpperCase());
}

let performers = 0;

/** What listPerformer lists a DJ with: their name, and the rest of their basics and performer section. */
type PerformerFields = JsonObject & { name?: string };

/**
 * Lists a DJ numbered after the last (did:plc:performer<n>), the way listDj does: `performer`'s name, bio and location
 * (Berlin by default; `location: undefined` leaves it out) as their profile's basics, and the rest over
 * `genres: ['techno']` as its performer section. Returns their performer URI, their profile.
 */
async function listPerformer(hv: FakeHappyView, performer: PerformerFields = {}): Promise<string> {
	performers += 1;
	const did = `did:plc:performer${performers}`;
	const { name = `DJ ${performers}`, bio, location, ...section } = performer;
	const place = 'location' in performer ? location : { city: 'Berlin', country: 'DE', ...BERLIN };
	const sections: JsonObject = JSON.parse(JSON.stringify({ performer: { genres: ['techno'], ...section } }));
	const basics: JsonObject = JSON.parse(JSON.stringify({ bio, location: place }));

	// profileRecord gives a place unless basics names one.
	await listDj(hv, did, name, sections, place === undefined ? { location: undefined, ...basics } : basics);

	return profileOf(did);
}

/** The lexicon of happyview-fixtures' test.fake.stored, which lists what a record script stored. */
const STORED = parseLexiconDoc({
	lexicon: 1,
	id: 'test.fake.stored',
	defs: {
		main: {
			type: 'query',
			parameters: { type: 'params', required: ['collection'], properties: { collection: { type: 'string' } } }
		}
	}
});

/** The URIs of the records of `collection` `hv` stored, by record key, which the app's queries filter again. */
const storedUris = async (hv: FakeHappyView, collection: string) =>
	(await hv.fetch(`http://happyview.test/xrpc/test.fake.stored?collection=${collection}`)).json();

type Sets = { sets: (DjSetView & { tracks?: unknown })[] };

type Records = DirectoryOutputs['listRecords'];

let played = 0;

/**
 * Delivers a dj.set record like Jetstream would, with `fields` over valid defaults, each played a day after the
 * last. Returns its URI and CID.
 */
async function publishSet(hv: FakeHappyView, did: string, fields: JsonObject = {}): Promise<StrongRef> {
	played += 1;
	const rkey = `3s${String(played).padStart(11, '0')}`;

	const value = {
		$type: COLLECTION.djSet,
		date: new Date(Date.UTC(2026, 0, played)).toISOString().slice(0, 10),
		tracks: [{ trackName: 'One', artist: 'A' }, { unidentified: true }],
		createdAt: '2026-10-01T00:00:00.000Z',
		...fields
	};

	const cid = (await cidForLex(jsonToLex(value))).toString();
	await hv.ingest({ did, collection: COLLECTION.djSet, rkey, cid, record: value });

	return { uri: `at://${did}/${COLLECTION.djSet}/${rkey}`, cid };
}

const names = (page: { projects: View[] }) => page.projects.map((project) => project.record.profile.name);

let published = 0;

/**
 * Delivers a project record like Jetstream would, from the root account unless `did` says otherwise, with `profile`
 * and `record` fields over valid defaults. Each one is a minute newer than the last. Returns its URI.
 */
async function publish(
	hv: FakeHappyView,
	profile: JsonObject = {},
	record: JsonObject = {},
	options: { did?: string; rkey?: string } = {}
): Promise<string> {
	const { did, rkey, value } = projectRecord(profile, record, options);
	const cid = (await cidForLex(jsonToLex(value))).toString();
	await hv.ingest({ did, collection: COLLECTION.project, rkey, cid, record: value });

	return `at://${did}/${COLLECTION.project}/${rkey}`;
}

/** A valid project record with `profile` and `record` fields over the defaults, a minute newer than the last. */
function projectRecord(
	profile: JsonObject = {},
	record: JsonObject = {},
	options: { did?: string; rkey?: string } = {}
) {
	published += 1;
	const { did = ROOT, rkey = `3k${String(published).padStart(11, '0')}` } = options;
	const createdAt = new Date(Date.UTC(2026, 0, 1) + published * 60_000).toISOString();

	const value = {
		slug: `project-${published}`,
		profile: {
			name: `Project ${published}`,
			kind: 'solo',
			genres: ['techno'],
			location: { city: 'Berlin', country: 'DE', ...BERLIN },
			...profile
		},
		managers: [],
		status: 'active',
		revision: 1,
		createdBy: ROOT,
		createdAt,
		updatedAt: createdAt,
		...record
	};

	return { did, rkey, value };
}

describe('record script', () => {
	it('indexes valid project records from the root account only', async () => {
		// The queries only read the root account's records anyway, so a probe shows what got stored at all.
		const hv = new FakeHappyView(ROOT, { lexicons: [STORED] });

		await publish(hv, { name: 'Squatter' }, {}, { did: 'did:plc:stranger' });
		const paused = await publish(hv, { name: 'Paused' }, { status: 'paused' });
		const placeless = await publish(hv, { location: { city: 'Berlin' } });
		const genreless = await publish(hv, { genres: 'house' });
		const stringly = await publish(hv, { capacity: { min: '100' } });
		const badLevel = await publish(hv, { fees: [{ tier: 'emerging' }, { tier: 2 }] });
		const badFee = await publish(hv, { fee: 'emerging' });
		const valid = await publish(hv, { name: 'Valid' });
		const levels = await publish(hv, { fees: [{ tier: 'emerging' }, { label: 'Festivals', tier: 'headliner' }] });
		const legacy = await publish(hv, { fee: { tier: 'emerging' } });

		expect(await storedUris(hv, COLLECTION.project)).toEqual([{ uri: valid }, { uri: levels }, { uri: legacy }]);
		expect(hv.logs).toEqual([
			`skipped ${paused}: bad slug, status, or managers`,
			`skipped ${placeless}: bad place`,
			`skipped ${genreless}: bad name, kind, or genres`,
			`skipped ${stringly}: bad capacity`,
			`skipped ${badLevel}: bad fee`,
			`skipped ${badFee}: bad fee`
		]);
	});

	it('replaces a project on update and removes it on delete', async () => {
		const hv = new FakeHappyView(ROOT);
		const uri = await publish(hv, { name: 'Before' }, {}, { rkey: 'kept' });
		await publish(hv, { name: 'After' }, {}, { rkey: 'kept' });
		expect(names(await query<Page>(hv, 'searchProjects'))).toEqual(['After']);

		await hv.ingest({ did: ROOT, collection: COLLECTION.project, rkey: 'kept', cid: '', record: null });
		expect(await query(hv, 'getProject', { uri })).toEqual({});
	});
});

describe('getProject and getProjects', () => {
	it('finds a project by URI or slug, in any status', async () => {
		const hv = new FakeHappyView(ROOT);
		const first = await publish(hv, { name: 'First' }, { slug: 'echo', status: 'hidden' });
		await publish(hv, { name: 'Second' }, { slug: 'echo' });

		expect(await query(hv, 'getProject', { uri: first })).toMatchObject({
			project: { uri: first, cid: expect.any(String) }
		});
		expect(await query(hv, 'getProject', { slug: 'echo' })).toMatchObject({
			project: { record: { profile: { name: 'First' } } }
		});
		expect(await query(hv, 'getProject', { slug: 'nope' })).toEqual({});
		expect(await query(hv, 'getProject')).toEqual({});
	});

	it('counts the managers with DJ stats or sets on file, once each', async () => {
		const hv = new FakeHappyView(ROOT);
		await publish(hv, {}, { slug: 'duo', managers: ['did:plc:stats', 'did:plc:sets', 'did:plc:none'] });
		await publish(hv, {}, { slug: 'quiet', managers: ['did:plc:none'] });
		await publish(hv, {}, { slug: 'unclaimed', managers: [] });

		const set = {
			date: '2026-01-01',
			tracks: [{ trackName: 'One', artist: 'A' }],
			createdAt: '2026-10-01T00:00:00.000Z'
		};

		await ingest(hv, 'did:plc:stats', COLLECTION.djProfile, 'self', { generatedAt: '2026-10-01T00:00:00.000Z' });
		await ingest(hv, 'did:plc:stats', COLLECTION.djSet, 'a', set);
		await ingest(hv, 'did:plc:sets', COLLECTION.djSet, 'a', set);
		await ingest(hv, 'did:plc:sets', COLLECTION.djSet, 'b', set);
		await ingest(hv, 'did:plc:elsewhere', COLLECTION.djSet, 'a', set);

		expect(await query(hv, 'getProject', { slug: 'duo', counts: true })).toMatchObject({ djs: 2 });
		expect(await query(hv, 'getProject', { slug: 'quiet', counts: true })).toMatchObject({ djs: 0 });
		expect(await query(hv, 'getProject', { slug: 'unclaimed', counts: true })).toMatchObject({ djs: 0 });
	});

	it('returns projects in the order asked for, once each, without unknown ones', async () => {
		const hv = new FakeHappyView(ROOT);
		const a = await publish(hv, { name: 'A' }, { status: 'archived' });
		const b = await publish(hv, { name: 'B' });
		const missing = `at://${ROOT}/${COLLECTION.project}/missing`;

		expect(names(await query<Page>(hv, 'getProjects', { uris: [b, missing, a, b] }))).toEqual(['B', 'A']);
		expect(names(await query<Page>(hv, 'getProjects', { uris: a }))).toEqual(['A']);
	});
});

describe('getStats', () => {
	it('counts the listed DJs, and lists their genres and cities, most common first', async () => {
		const hv = new FakeHappyView(ROOT);
		const empty = await query(hv, 'getStats');
		expect(empty).toEqual({ total: 0, djs: 0, cityCount: 0, genres: [], cities: [] });

		await listPerformer(hv, { genres: ['techno', 'house'] });
		await listPerformer(hv, { genres: ['house'], location: { city: 'Hamburg', country: 'de' } });
		// A DJ whose performer section names no genres counts the ones they play most.
		await listDj(hv, 'did:plc:ada', 'Ada', { performer: {} }, { location: { city: 'Leipzig', country: 'DE' } });
		await ingest(hv, 'did:plc:ada', COLLECTION.djProfile, 'self', { genres: [{ name: 'Ambient', share: 80 }] });
		// None of these is a listed performer.
		await listListing(hv, 'act', 'Crew');
		await listListing(hv, 'party', 'Late');
		await ingest(hv, 'did:plc:unlisted', COLLECTION.profile, 'self', profileRecord('Unlisted'));

		expect(await query(hv, 'getStats')).toEqual({
			total: 3,
			djs: 3,
			cityCount: 3,
			genres: [
				{ value: 'house', count: 2 },
				{ value: 'Ambient', count: 1 },
				{ value: 'techno', count: 1 }
			],
			cities: [
				{ city: 'Berlin', country: 'DE', count: 1 },
				{ city: 'Hamburg', country: 'DE', count: 1 },
				{ city: 'Leipzig', country: 'DE', count: 1 }
			]
		});
	});

	it("counts no DJ the app says isn't active, nor their genres or city", async () => {
		const hv = new FakeHappyView(ROOT);
		const disco = { performer: { genres: ['disco'] } };
		await listDj(hv, 'did:plc:ada', 'Ada', undefined, { location: { city: 'Leipzig', country: 'DE' } });
		await listDj(hv, 'did:plc:bea', 'Bea', disco, { location: { city: 'Hamburg', country: 'DE' } });

		expect(await query(hv, 'getStats', { inactive: 'did:plc:bea' })).toEqual({
			total: 1,
			djs: 1,
			cityCount: 1,
			genres: [],
			cities: [{ city: 'Leipzig', country: 'DE', count: 1 }]
		});
		expect(await query(hv, 'getStats')).toMatchObject({ djs: 2, cityCount: 2, genres: [{ value: 'disco', count: 1 }] });
	});

	it('lists equally common genres by name in any case, then as written, and same-named cities by country', async () => {
		const hv = new FakeHappyView(ROOT);
		await listPerformer(hv, { genres: ['house'], location: { city: 'Berlin', country: 'US' } });
		await listPerformer(hv, { genres: ['House'], location: { city: 'Berlin', country: 'DE' } });

		expect(await query(hv, 'getStats')).toMatchObject({
			genres: [
				{ value: 'House', count: 1 },
				{ value: 'house', count: 1 }
			],
			cities: [
				{ city: 'Berlin', country: 'DE', count: 1 },
				{ city: 'Berlin', country: 'US', count: 1 }
			]
		});
	});

	it('lists genres past U+FFFF after the rest, in UTF-8 byte order', async () => {
		const hv = new FakeHappyView(ROOT);
		await listPerformer(hv, { genres: ['𝄞 jazz', '𝄞', 'Ｚ'] });

		expect(await query(hv, 'getStats')).toMatchObject({
			genres: [
				{ value: 'Ｚ', count: 1 },
				{ value: '𝄞', count: 1 },
				{ value: '𝄞 jazz', count: 1 }
			]
		});
	});
});

describe('set record script', () => {
	it("keeps every account's sets and serves those by the directory's DJs, without their tracks", async () => {
		const hv = new FakeHappyView(ROOT);
		// Only listed DJs count: not the people of a listing in someone else's repo, of a party, or of an act.
		const squat = await listListing(hv, 'act', 'Squat', { did: 'did:plc:stranger', people: ['did:plc:faker'] });
		await listListing(hv, 'party', 'Late', { people: ['did:plc:host'] });
		await listDj(hv, 'did:plc:dj', 'DJ');
		await listListing(hv, 'act', 'Crew', { people: ['did:plc:member'] });

		// Dated here, since publishSet's own dates count on from whichever tests ran first.
		const kept = await publishSet(hv, 'did:plc:dj', {
			title: 'Closing',
			date: '2026-01-01',
			kind: 'club',
			venue: 'Tresor',
			location: {
				$type: 'community.lexicon.location.address',
				country: 'DE',
				locality: 'Berlin',
				street: 'Köpenicker'
			},
			// These are read through getRecords, never from a setView, so setViews leave them out.
			sources: [{ kind: 'history' }],
			recording: { uri: 'at://did:plc:dj/fm.plyr.track/one', cid: 'bafyreie5737gdxlw' }
		});

		const bare = await publishSet(hv, 'did:plc:dj', {
			date: '2026-01-02',
			location: { $type: 'other.place', name: 'Somewhere' }
		});

		await publishSet(hv, 'did:plc:member', { date: '2026-01-03' });
		await publishSet(hv, 'did:plc:faker');
		await publishSet(hv, 'did:plc:host');
		await publishSet(hv, 'did:plc:nobody');
		const broken = await publishSet(hv, 'did:plc:dj', { date: 20260101 });

		const { sets } = await query<Sets>(hv, 'listSets', {
			actors: ['did:plc:dj', 'did:plc:faker', 'did:plc:host', 'did:plc:nobody', 'did:plc:member']
		});

		expect(sets).toEqual([
			{ ...bare, date: '2026-01-02', trackCount: 2 },
			{
				...kept,
				title: 'Closing',
				date: '2026-01-01',
				kind: 'club',
				venue: 'Tresor',
				location: {
					$type: 'community.lexicon.location.address',
					country: 'DE',
					locality: 'Berlin',
					street: 'Köpenicker'
				},
				trackCount: 2
			}
		]);
		expect(hv.logs).toEqual([`skipped ${squat}: not the root`, `skipped ${broken.uri}: bad date or tracks`]);
		// Kept for when they're listed, and the support queries leave them out until then.
		expect(
			(await query<Records>(hv, 'listRecords', { actor: 'did:plc:nobody', collection: COLLECTION.djSet })).records
		).toHaveLength(1);
		expect((await query<Sets>(hv, 'getSets', { uris: kept.uri })).sets).toHaveLength(1);
	});

	it('keeps what the DJ sets block and locallibrary read: the tracklist, people, links, recording, sources and address as written', async () => {
		const hv = new FakeHappyView(ROOT);

		const tracks = [
			{
				trackName: 'One',
				artist: 'A',
				recordingMbId: `mbid:${mbid(1)}`,
				bpmCentis: 12_800,
				key: '8A',
				startSeconds: 0
			},
			{ unidentified: true, bpmCentis: 13_000, key: '9A', transitionIn: { technique: 'blend', harmony: 'adjacent' } }
		];

		const set = await publishSet(hv, 'did:plc:dj', {
			tracks,
			playedWith: [{ name: 'Two Rooms' }],
			links: [{ uri: 'https://mixes.test/one', name: 'Mixcloud' }],
			recording: { uri: 'at://did:plc:dj/fm.plyr.track/one', cid: 'bafyreie5737gdxlw' },
			event: 'at://did:plc:dj/community.lexicon.calendar.event/one',
			sources: [{ kind: 'history' }],
			location: address('Berlin')
		});

		const [record] = (await query<Records>(hv, 'getRecords', { uris: set.uri })).records;

		expect(record).toEqual({
			...set,
			value: expect.objectContaining({
				tracks,
				playedWith: [{ name: 'Two Rooms' }],
				links: [{ uri: 'https://mixes.test/one', name: 'Mixcloud' }],
				recording: { uri: 'at://did:plc:dj/fm.plyr.track/one', cid: 'bafyreie5737gdxlw' },
				event: 'at://did:plc:dj/community.lexicon.calendar.event/one',
				sources: [{ kind: 'history' }],
				location: address('Berlin'),
				createdAt: '2026-10-01T00:00:00.000Z',
				trackCount: 2
			})
		});
	});

	it("leaves out strings longer than the directory's views allow, so the queries that show them still answer", async () => {
		const hv = new FakeHappyView(ROOT);
		await listDj(hv, 'did:plc:dj', 'DJ');
		const long = (bytes: number) => 'x'.repeat(bytes);

		const set = await publishSet(hv, 'did:plc:dj', {
			title: long(1001),
			kind: long(641),
			venue: 'Tresor',
			location: { ...address('Berlin'), locality: long(1001) },
			tracks: [
				{ trackName: long(3001), artist: 'A' },
				{ trackName: 'Credit', artist: long(3001) },
				{ trackName: 'Names', artists: [{ artistName: long(2561) }, { artistName: 'B' }] },
				{ trackName: 'Pair', artists: [{ artistName: long(2000) }, { artistName: 'y'.repeat(2000) }] },
				{ trackName: 'Kept', artist: 'C' }
			]
		});

		expect((await query<Sets>(hv, 'getSets', { uris: set.uri })).sets).toEqual([
			{ ...set, date: expect.any(String), venue: 'Tresor', trackCount: 5 }
		]);

		const [record] = (await query<Records>(hv, 'getRecords', { uris: set.uri })).records;
		expect(record.value).toMatchObject({
			namedTracks: [
				{ title: 'Names', artists: [{ artistName: 'B' }] },
				{ title: 'Kept', artists: [{ artistName: 'C' }] }
			]
		});
	});

	it("passes over a credited artist that isn't an object", async () => {
		const hv = new FakeHappyView(ROOT);
		await listDj(hv, 'did:plc:dj', 'DJ');

		const set = await publishSet(hv, 'did:plc:dj', {
			tracks: [{ trackName: 'Odd', artists: ['A', { artistName: 'B' }] }]
		});

		const [record] = (await query<Records>(hv, 'getRecords', { uris: set.uri })).records;
		expect(record.value).toMatchObject({ namedTracks: [{ title: 'Odd', artists: [{ artistName: 'B' }] }] });
	});

	it("leaves out an address the set views can't show, so the queries that show the set still answer", async () => {
		const hv = new FakeHappyView(ROOT);
		await listDj(hv, 'did:plc:dj', 'DJ');

		for (const location of [
			{ ...address('Berlin'), region: 5 },
			{ ...address('Berlin'), street: null },
			{ ...address('Berlin'), country: 'D' },
			{ ...address('Berlin'), name: ['Tresor'] }
		])
			await publishSet(hv, 'did:plc:dj', { location });
		const kept = await publishSet(hv, 'did:plc:dj', { location: { ...address('Berlin'), region: 'Berlin' } });

		const { sets } = await query<Sets>(hv, 'listSets', { actors: ['did:plc:dj'] });
		expect(sets.map((set) => set.location)).toEqual([{ ...address('Berlin'), region: 'Berlin' }, ...Array(4)]);
		expect(sets[0].uri).toBe(kept.uri);
	});

	// HappyView's own tests (dj/set.test.ts, which CI also runs at 750,000 instructions) hold this set to the limit.
	it(
		'credits the first eight artists of a track, even on the longest set the lexicon allows',
		{ tags: ['large'] },
		async () => {
			const hv = new FakeHappyView(ROOT);
			const artists = Array.from({ length: 32 }, (_, i) => ({ artistName: `Artist ${i}`, artistMbId: mbid(i) }));
			const tracks = Array.from({ length: 500 }, (_, i) => ({ trackName: `Track ${i}`, artists }));
			const set = await publishSet(hv, 'did:plc:dj', { tracks });

			const credited = artists.slice(0, 8);
			const [record] = (await query<Records>(hv, 'getRecords', { uris: set.uri })).records;
			expect(record.value).toMatchObject({
				trackCount: 500,
				namedTracks: tracks.map(({ trackName }) => ({ title: trackName, artists: credited }))
			});
		}
	);

	it('keeps and logs how many tracks a set leaves uncounted once its credits spend their work', async () => {
		const hv = new FakeHappyView(ROOT);

		// 40 distinct acts a line: the set's work runs out after its 133rd track.
		const tracks = Array.from({ length: 150 }, (_, i) => ({
			trackName: `Track ${i}`,
			artist: Array.from({ length: 40 }, (_, j) => `Act ${i}-${j}`).join(', ')
		}));

		const set = await publishSet(hv, 'did:plc:dj', { tracks });

		const [record] = (await query<Records>(hv, 'getRecords', { uris: set.uri })).records;
		expect(record.value).toMatchObject({ trackCount: 150, uncountedTracks: 17 });
		expect(hv.logs).toEqual([`set ${set.uri} spent its credits' work: 17 tracks not counted`]);
	});

	it('credits each name a credit line gives once, without empty names or placeholders', async () => {
		const hv = new FakeHappyView(ROOT);

		const set = await publishSet(hv, 'did:plc:dj', {
			tracks: [
				{ trackName: 'Twice', artist: 'Kano, kano, Ghetts, Ghetts' },
				{ trackName: 'Gap', artist: 'Ferrule, , ID' },
				{ trackName: 'Same', artist: 'Kano & kano' },
				{ trackName: 'Loose', artist: 'Skepta', artists: ['Skepta'] }
			]
		});

		const [record] = (await query<Records>(hv, 'getRecords', { uris: set.uri })).records;
		expect(record.value).toMatchObject({
			namedTracks: [
				{
					artists: [
						{ artistName: 'Kano', key: 'kano' },
						{ artistName: 'Ghetts', key: 'ghetts' }
					],
					key: 'ghetts, kano\ntwice'
				},
				{ artists: [{ artistName: 'Ferrule', key: 'ferrule' }], key: 'ferrule, id\ngap' },
				{ artists: [{ artistName: 'Kano & kano', key: 'kano & kano' }], key: 'kano\nsame' },
				{ artists: [{ artistName: 'Skepta', key: 'skepta' }], key: 'skepta\nloose' }
			]
		});
		// An act twice over isn't a collaboration.
		expect(JSON.stringify(record.value)).not.toContain('"parts"');
	});

	it('tells a track apart by the first 32 acts its credit line names', async () => {
		const hv = new FakeHappyView(ROOT);
		const credited = Array.from({ length: 40 }, (_, i) => `Act ${String(i).padStart(2, '0')}`);
		const set = await publishSet(hv, 'did:plc:dj', { tracks: [{ trackName: 'Crowd', artist: credited.join(', ') }] });

		const [record] = (await query<Records>(hv, 'getRecords', { uris: set.uri })).records;
		expect(record.value).toMatchObject({
			namedTracks: [
				{
					artists: credited.slice(0, 8).map((act) => ({ artistName: act, key: act.toLowerCase() })),
					key: `${credited.slice(0, 32).join(', ').toLowerCase()}\ncrowd`
				}
			]
		});
	});

	it('removes a deleted set', async () => {
		const hv = new FakeHappyView(ROOT);
		await listDj(hv, 'did:plc:dj', 'DJ');
		const set = await publishSet(hv, 'did:plc:dj');

		await remove(hv, set.uri);
		expect((await query<Sets>(hv, 'getSets', { uris: [set.uri] })).sets).toEqual([]);
	});
});

describe('recording record script', () => {
	const AUDIO = {
		$type: 'blob',
		ref: { $link: 'bafkreihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku' },
		mimeType: 'audio/mp4',
		size: 125_000_000
	};

	it("keeps every account's recordings with only what the site plays them by, and removes a deleted one", async () => {
		const hv = new FakeHappyView(ROOT);
		const createdAt = '2026-10-01T00:00:00.000Z';

		const recording = (rkey: string, record: JsonObject) =>
			ingest(hv, 'did:plc:anyone', COLLECTION.djRecording, rkey, record);

		const kept = await recording('3kept', {
			audio: AUDIO,
			durationSeconds: 7_200,
			createdAt,
			title: 'not in the lexicon'
		});

		const unmeasured = await recording('3unmeasured', { audio: AUDIO, durationSeconds: 0, createdAt });

		const skipped = [
			await recording('3link', { audio: 'https://mixes.test/one.m4a', createdAt }),
			await recording('3unlinked', { audio: { ...AUDIO, ref: {} }, createdAt }),
			await recording('3negative', { audio: { ...AUDIO, size: -1 }, createdAt }),
			await recording('3silent', { createdAt })
		];

		const uris = [kept, unmeasured, ...skipped].map(({ uri }) => uri);

		expect((await query<Records>(hv, 'getRecords', { uris })).records).toEqual([
			{ ...kept, value: { audio: AUDIO, durationSeconds: 7_200, createdAt } },
			{ ...unmeasured, value: { audio: AUDIO, createdAt } }
		]);
		expect(hv.logs).toEqual(skipped.map(({ uri }) => `skipped ${uri}: no audio blob`));

		await remove(hv, kept.uri);
		expect((await query<Records>(hv, 'getRecords', { uris })).records).toEqual([
			{ ...unmeasured, value: { audio: AUDIO, createdAt } }
		]);
	});
});

describe('getSets and listSets', () => {
	it('returns sets in the order asked for, once each, without unknown ones', async () => {
		const hv = new FakeHappyView(ROOT);
		await listDjs(hv, 'a', 'b');
		const a = await publishSet(hv, 'did:plc:a', { title: 'A' });
		const b = await publishSet(hv, 'did:plc:b', { title: 'B' });
		const missing = `at://did:plc:a/${COLLECTION.djSet}/missing`;

		const { sets } = await query<Sets>(hv, 'getSets', { uris: [b.uri, missing, a.uri, b.uri] });
		expect(sets.map((set) => set.title)).toEqual(['B', 'A']);
		// A URI naming only an account names no set.
		expect(await query<Sets>(hv, 'getSets', { uris: ['at://did:plc:a'] })).toEqual({ sets: [] });
		expect(await query<Sets>(hv, 'getSets', { uris: ['at://did:plc:a', a.uri] })).toMatchObject({
			sets: [{ uri: a.uri }]
		});
	});

	it("leaves out the sets of accounts the app says aren't active", async () => {
		const hv = new FakeHappyView(ROOT);
		await listDjs(hv, 'a', 'b');
		const a = await publishSet(hv, 'did:plc:a', { title: 'A' });
		const b = await publishSet(hv, 'did:plc:b', { title: 'B' });

		const { sets } = await query<Sets>(hv, 'getSets', { uris: [a.uri, b.uri], inactive: 'did:plc:b' });
		expect(sets.map((set) => set.title)).toEqual(['A']);
	});

	it('lists only the accounts asked for, most recently played first, up to the limit', async () => {
		const hv = new FakeHappyView(ROOT);
		await listDjs(hv, 'a', 'b', 'c');

		for (const title of ['A1', 'B1', 'C1', 'A2', 'B2'])
			await publishSet(hv, `did:plc:${title[0].toLowerCase()}`, { title });

		const titles = async (params: Params) => (await query<Sets>(hv, 'listSets', params)).sets.map((set) => set.title);

		expect(await titles({ actors: ['did:plc:a', 'did:plc:b'] })).toEqual(['B2', 'A2', 'B1', 'A1']);
		expect(await titles({ actors: 'did:plc:c' })).toEqual(['C1']);
		expect(await titles({ actors: ['did:plc:a', 'did:plc:b'], limit: 1 })).toEqual(['B2']);
	});

	it('stops reading the sets of a DJ who stops being listed', async () => {
		const hv = new FakeHappyView(ROOT);
		await listDj(hv, 'did:plc:a', 'A');
		const leaving = [await listDj(hv, 'did:plc:b', 'B'), await listDj(hv, 'did:plc:c', 'C')];
		const sets: string[] = [];

		for (const dj of ['a', 'b', 'c']) sets.push((await publishSet(hv, `did:plc:${dj}`)).uri);
		const found = async () => (await query<Sets>(hv, 'getSets', { uris: sets })).sets.map((set) => set.uri);

		expect(await found()).toEqual(sets);

		for (const listing of leaving) await remove(hv, listing);
		expect(await found()).toEqual(sets.slice(0, 1));
	});
});

describe('getRecords and listRecords', () => {
	it('returns records of any collection in the order asked for, once each, without unknown ones', async () => {
		const hv = new FakeHappyView(ROOT);
		const party = await listListing(hv, 'party', 'Neon Tide');
		const set = await publishSet(hv, 'did:plc:dj');
		const missing = `at://did:plc:dj/${COLLECTION.djSet}/missing`;

		const { records } = await query<Records>(hv, 'getRecords', { uris: [set.uri, missing, party, set.uri] });

		expect(records.map((record) => record.uri)).toEqual([set.uri, party]);
		expect(records[1]).toMatchObject({ cid: expect.any(String), value: { name: 'Neon Tide' } });
	});

	it("lists one account's records of one collection, last record key first, a page at a time", async () => {
		const hv = new FakeHappyView(ROOT);
		const sets = [];

		for (let i = 0; i < 5; i++) sets.push((await publishSet(hv, 'did:plc:dj')).uri);
		await publishSet(hv, 'did:plc:other');
		await ingest(hv, 'did:plc:dj', COLLECTION.djProfile, 'self', { generatedAt: '2026-10-01T00:00:00.000Z' });

		const page = async (params: Params = {}) => {
			const result = await query<Records>(hv, 'listRecords', {
				actor: 'did:plc:dj',
				collection: COLLECTION.djSet,
				...params
			});

			return { uris: result.records.map((record) => record.uri), cursor: result.cursor };
		};

		const first = await page({ limit: 2 });
		expect(first.uris).toEqual([sets[4], sets[3]]);
		const second = await page({ limit: 2, cursor: first.cursor! });
		expect(second.uris).toEqual([sets[2], sets[1]]);
		expect(await page({ limit: 2, cursor: second.cursor! })).toEqual({ uris: [sets[0]], cursor: undefined });
		expect((await page()).uris).toEqual(sets.toReversed());
	});
});

describe('reading through to the PDS', () => {
	const PLC_DID = 'did:plc:abcdefghijklmnopqrstuvwx';
	const WEB_DID = 'did:web:dj.example.com';

	/** The DID documents and PDS records `web` answers with: `records` by the URL of their DID's PDS. */
	async function network(hv: FakeHappyView, records: Record<string, (JsonObject & { rkey: string })[]>) {
		const answers = new Map<string, string>([
			[`https://plc.directory/${PLC_DID}`, didDocument(PLC_DID, 'https://pds.example.com/')],
			['https://dj.example.com/.well-known/did.json', didDocument(WEB_DID, 'https://web.example.com')]
		]);

		for (const [pds, values] of Object.entries(records)) {
			const did = pds === 'https://pds.example.com' ? PLC_DID : WEB_DID;
			const listed = [];

			for (const value of values) {
				const { rkey } = value;
				const record = { uri: `at://${did}/${COLLECTION.djProfile}/${rkey}`, cid: await recordCid(value), value };
				const search = `repo=${encodeURIComponent(did)}&collection=${COLLECTION.djProfile}&rkey=${rkey}`;
				// ast-grep-ignore: no-direct-pds-read (a URL the fake PDS answers in the emulator; nothing is fetched)
				answers.set(`${pds}/xrpc/com.atproto.repo.getRecord?${search}`, JSON.stringify(record));
				listed.push(record);
			}

			// A PDS lists newest first, and pages by the last record key it listed.
			listed.reverse();

			for (const [limit, cursor, page] of [
				[3, undefined, listed.slice(0, 3)],
				[3, listed[1]?.uri.split('/').at(-1), listed.slice(2, 5)]
			] as const) {
				const search =
					`repo=${encodeURIComponent(did)}&collection=${COLLECTION.djProfile}&limit=${limit}&reverse=false` +
					(cursor ? `&cursor=${cursor}` : '');

				// ast-grep-ignore: no-direct-pds-read (a URL the fake PDS answers in the emulator; nothing is fetched)
				answers.set(`${pds}/xrpc/com.atproto.repo.listRecords?${search}`, JSON.stringify({ records: page }));
			}
		}

		hv.web = (url) => {
			const body = answers.get(url);

			return body === undefined ? { status: 404, body: '{"error":"RecordNotFound"}' } : { status: 200, body };
		};
	}

	function didDocument(did: string, pds: string) {
		return JSON.stringify({
			id: did,
			service: [{ id: '#atproto_pds', type: 'AtprotoPersonalDataServer', serviceEndpoint: pds }]
		});
	}

	async function recordCid(value: JsonObject) {
		return (await cidForLex(jsonToLex(value))).toString();
	}

	const uris = async (hv: FakeHappyView, wanted: string[]) =>
		(await query<Records>(hv, 'getRecords', { uris: wanted })).records.map((record) => [record.uri, record.value]);

	it('answers from the index without asking any PDS', async () => {
		const hv = new FakeHappyView(ROOT);
		await network(hv, {});
		await ingest(hv, PLC_DID, COLLECTION.djProfile, 'self', { generatedAt: '2026-10-01T00:00:00.000Z' });

		expect(await uris(hv, [`at://${PLC_DID}/${COLLECTION.djProfile}/self`])).toEqual([
			[
				`at://${PLC_DID}/${COLLECTION.djProfile}/self`,
				{ $type: COLLECTION.djProfile, generatedAt: '2026-10-01T00:00:00.000Z' }
			]
		]);
		expect(hv.requests).toEqual([]);
	});

	it("reads what the index lacks from the account's PDS, by did:plc or did:web, as written", async () => {
		const hv = new FakeHappyView(ROOT);
		const fromPlc = { rkey: 'self', generatedAt: '2026-10-01T00:00:00.000Z', unchecked: 1 };
		const fromWeb = { rkey: 'self', generatedAt: '2026-10-02T00:00:00.000Z' };
		await network(hv, { 'https://pds.example.com': [fromPlc], 'https://web.example.com': [fromWeb] });
		const plc = `at://${PLC_DID}/${COLLECTION.djProfile}/self`;
		const web = `at://${WEB_DID}/${COLLECTION.djProfile}/self`;

		expect(await uris(hv, [web, plc, web])).toEqual([
			[web, fromWeb],
			[plc, fromPlc]
		]);
		// Each DID's document once, then its record.
		expect(hv.requests).toHaveLength(4);
		expect(hv.logs).toEqual([]);
	});

	it("leaves out a record neither has, an account with no readable PDS, and a collection it doesn't read through for", async () => {
		const hv = new FakeHappyView(ROOT);
		await network(hv, { 'https://pds.example.com': [] });

		expect(
			await uris(hv, [
				`at://${PLC_DID}/${COLLECTION.djProfile}/self`,
				`at://did:key:z6MkhaXgBZDvotDkL5257faiztiGiC2QtKLGpbnnEGta2doK/${COLLECTION.djProfile}/self`,
				`at://did:plc:NOT-BASE32/${COLLECTION.djProfile}/self`,
				`at://did:web:gone.example.com/${COLLECTION.djProfile}/self`
			])
		).toEqual([]);
		expect(hv.requests).toEqual([
			`https://plc.directory/${PLC_DID}`,
			// ast-grep-ignore: no-direct-pds-read (a URL the fake PDS answers in the emulator; nothing is fetched)
			`https://pds.example.com/xrpc/com.atproto.repo.getRecord?repo=${encodeURIComponent(PLC_DID)}&collection=${COLLECTION.djProfile}&rkey=self`,
			'https://gone.example.com/.well-known/did.json'
		]);

		hv.requests.length = 0;
		expect(
			await uris(hv, [
				`at://${PLC_DID}/${COLLECTION.djSet}/3set`,
				`at://${PLC_DID}/${COLLECTION.project}/3p`,
				`at://${PLC_DID}/${BSKY_PROFILE}/self`
			])
		).toEqual([]);
		expect(hv.requests).toEqual([]);
	});

	it("lists what the index lacks from the account's PDS, last record key first, a page at a time", async () => {
		const hv = new FakeHappyView(ROOT);
		const records = ['3a', '3b', '3c', '3d', '3e'].map((rkey) => ({ rkey, generatedAt: '2026-10-01T00:00:00.000Z' }));
		await network(hv, { 'https://pds.example.com': records });

		const page = async (cursor?: string) => {
			const first = { actor: PLC_DID, collection: COLLECTION.djProfile, limit: 2 };
			const result = await query<Records>(hv, 'listRecords', cursor ? { ...first, cursor } : first);

			return { rkeys: result.records.map((record) => record.uri.split('/').at(-1)), cursor: result.cursor };
		};

		const first = await page();
		expect(first).toEqual({ rkeys: ['3e', '3d'], cursor: '3d' });
		expect(await page(first.cursor)).toEqual({ rkeys: ['3c', '3b'], cursor: '3b' });
		// A collection the reads don't go through for stays on the index alone.
		hv.requests.length = 0;
		expect((await query<Records>(hv, 'listRecords', { actor: PLC_DID, collection: COLLECTION.djSet })).records).toEqual(
			[]
		);
		expect(hv.requests).toEqual([]);
	});
});

describe('DJ profile, rekordbox settings, player keys, and press kit record scripts', () => {
	const SETTINGS = 'computer.localnetwork.locallibrary.settings';
	const KEYBINDS = 'computer.localnetwork.locallibrary.keybinds';

	it("keeps every account's DJ stats, rekordbox settings and player keys as written, at the key self only", async () => {
		const hv = new FakeHappyView(ROOT);
		const profile = { generatedAt: '2026-10-01T00:00:00.000Z', tempo: { low: 120, high: 132, median: 126 } };
		const settings = { updatedAt: '2026-10-01T00:00:00.000Z', player: { quantize: 'on' } };
		const keybinds = { updatedAt: '2026-10-01T00:00:00.000Z', bindings: [{ action: 'playback.next', keys: [']'] }] };
		const kept = [];
		const uris = [];

		for (const [collection, record] of [
			[COLLECTION.djProfile, profile],
			[SETTINGS, settings],
			[KEYBINDS, keybinds]
		] as const) {
			kept.push({
				...(await ingest(hv, 'did:plc:anyone', collection, 'self', record)),
				value: { $type: collection, ...record }
			});
			uris.push(kept.at(-1)!.uri, (await ingest(hv, 'did:plc:anyone', collection, 'other', record)).uri);
		}

		expect((await query<Records>(hv, 'getRecords', { uris })).records).toEqual(kept);

		for (const collection of [SETTINGS, KEYBINDS])
			await hv.ingest({ did: 'did:plc:anyone', collection, rkey: 'self', cid: '', record: null });
		expect((await query<Records>(hv, 'getRecords', { uris })).records).toEqual(kept.slice(0, 1));
	});

	it("keeps the root's press kits of a DJ's profile as written, and nobody else's nor an act's", async () => {
		const hv = new FakeHappyView(ROOT);
		const act = `at://${ROOT}/${COLLECTION.listing}/3kact`;

		const epk = (fields: JsonObject = {}) => ({
			performer: profileOf('did:plc:dj'),
			title: 'Clubs',
			access: { anyone: 'review' },
			createdAt: '2026-10-01T00:00:00.000Z',
			...fields
		});

		const dj = await ingest(hv, ROOT, COLLECTION.epk, 'dj', epk());
		const crew = await ingest(hv, ROOT, COLLECTION.epk, 'act', epk({ performer: act }));

		const uris = [
			dj.uri,
			crew.uri,
			(await ingest(hv, 'did:plc:dj', COLLECTION.epk, 'theirs', epk())).uri,
			(
				await ingest(
					hv,
					ROOT,
					COLLECTION.epk,
					'elsewhere',
					epk({ performer: `at://did:plc:x/${COLLECTION.listing}/3k` })
				)
			).uri,
			(await ingest(hv, ROOT, COLLECTION.epk, 'other', epk({ performer: `at://did:plc:dj/${COLLECTION.profile}/x` })))
				.uri,
			(await ingest(hv, ROOT, COLLECTION.epk, 'set', epk({ performer: `at://did:plc:dj/${COLLECTION.djSet}/3k` }))).uri,
			(await ingest(hv, ROOT, COLLECTION.epk, 'odd', epk({ performer: 7 }))).uri
		];

		expect((await query<Records>(hv, 'getRecords', { uris })).records).toEqual([
			{ ...dj, value: { $type: COLLECTION.epk, ...epk() } }
		]);

		await remove(hv, dj.uri);
		expect((await query<Records>(hv, 'getRecords', { uris })).records).toEqual([]);
	});
});

type Charts = DirectoryOutputs['getCharts'];

type Artist = DirectoryOutputs['getArtist'];

const address = (locality: string) => ({ $type: 'community.lexicon.location.address', country: 'DE', locality });

/** A MusicBrainz ID that's easy to tell apart in a test. */
const mbid = (n: number) => `bead0000-cafe-4000-8000-${String(n).padStart(12, '0')}`;

describe('getCharts', () => {
	it('counts a DJ once per track, charts tracks three DJs support, and counts only those for artists', async () => {
		const hv = new FakeHappyView(ROOT);
		await listDjs(hv, 'a', 'b', 'c');
		const hit = { trackName: 'Hit', artist: 'Ferrule' };
		const pair = { trackName: 'Pair', artist: 'Ferrule' };
		await publishSet(hv, 'did:plc:a', { tracks: [hit, pair, hit] });
		await publishSet(hv, 'did:plc:a', { tracks: [hit] });
		await publishSet(hv, 'did:plc:b', { tracks: [hit, pair] });
		await publishSet(hv, 'did:plc:c', { tracks: [hit] });

		const charts = await query<Charts>(hv, 'getCharts');

		expect(charts.tracks).toEqual([
			{ id: 'name:ferrule\nhit', title: 'Hit', artist: 'Ferrule', artists: [{ name: 'Ferrule' }], supports: 3 }
		]);
		expect(charts.artists).toEqual([{ name: 'Ferrule', supports: 3, djCount: 3 }]);
	});

	it('gives an artist at most five supports from one DJ', async () => {
		const hv = new FakeHappyView(ROOT);
		await listDjs(hv, 'a', 'b', 'c');
		const tracks = Array.from({ length: 7 }, (_, i) => ({ trackName: `Cut ${i}`, artist: 'Kestrel Unit' }));

		for (const dj of ['a', 'b', 'c']) await publishSet(hv, `did:plc:${dj}`, { tracks });

		const charts = await query<Charts>(hv, 'getCharts', { limit: 2 });
		expect(charts.artists).toEqual([{ name: 'Kestrel Unit', supports: 15, djCount: 3 }]);
		expect(charts.tracks.map((track) => track.supports)).toEqual([3, 3]);
	});

	it('narrows to a city and a time, and lists the cities', async () => {
		const hv = new FakeHappyView(ROOT);
		await listDjs(hv, 'a', 'b', 'c');

		for (const dj of ['a', 'b', 'c']) {
			const did = `did:plc:${dj}`;
			const location = address('Berlin');
			await publishSet(hv, did, { date: '2026-09-10', location, tracks: [{ trackName: 'September', artist: 'X' }] });
			await publishSet(hv, did, { date: '2026-08-31', location, tracks: [{ trackName: 'August', artist: 'X' }] });

			await publishSet(hv, did, {
				date: '2026-09-11',
				location: address('Hamburg'),
				tracks: [{ trackName: 'Harbour', artist: 'Y' }]
			});
		}

		const titles = async (params: Params) =>
			(await query<Charts>(hv, 'getCharts', params)).tracks.map((track) => track.title).sort();

		expect(await titles({})).toEqual(['August', 'Harbour', 'September']);
		expect(await titles({ city: 'berlin', country: 'de' })).toEqual(['August', 'September']);
		expect(await titles({ since: '2026-09-01', before: '2026-10-01' })).toEqual(['Harbour', 'September']);
		expect(await titles({ since: '2026-09-01', city: 'Hamburg', country: 'DE' })).toEqual(['Harbour']);
		expect(await titles({ before: '2026-09-01' })).toEqual(['August']);

		expect((await query<Charts>(hv, 'getCharts', { city: 'Hamburg', country: 'DE' })).places).toEqual([
			{ city: 'Berlin', country: 'DE', count: 6 },
			{ city: 'Hamburg', country: 'DE', count: 3 }
		]);
	});

	it('counts a track as one whether a set names it by MBID (either form), ISRC, or title', async () => {
		const hv = new FakeHappyView(ROOT);
		await listDjs(hv, 'a', 'b', 'c', 'd');

		const plays = {
			a: {
				trackName: 'Glow',
				artist: 'Two Rooms',
				artists: [{ artistName: 'Two Rooms', artistMbId: `mbid:${mbid(9)}` }],
				recordingMbId: `mbid:${mbid(1).toUpperCase()}`,
				isrc: 'deaa12600001'
			},
			b: {
				trackName: 'Glow',
				artist: 'Two Rooms',
				artists: [{ artistName: 'Two Rooms', artistMbId: mbid(9) }],
				recordingMbId: mbid(1)
			},
			// Without a recording MBID, its ISRC finds the recording, and its artist's name finds theirs.
			c: { trackName: 'Glow (Edit)', artist: 'Two Rooms', isrc: 'DEAA12600001' },
			// With neither, its credit and title find it, in any case and spacing.
			d: { trackName: 'glow ', artist: 'two  ROOMS' }
		};

		for (const [dj, track] of Object.entries(plays)) await publishSet(hv, `did:plc:${dj}`, { tracks: [track] });

		const charts = await query<Charts>(hv, 'getCharts');
		expect(charts.tracks).toHaveLength(1);
		expect(charts.tracks[0]).toMatchObject({ id: `mbid:${mbid(1)}`, recordingMbId: mbid(1), supports: 4 });
		expect(charts.artists).toEqual([{ name: 'Two Rooms', mbid: mbid(9), supports: 4, djCount: 4 }]);
	});

	it('counts a collaboration for each act when one is credited alone, as one track whatever order it names them in', async () => {
		const hv = new FakeHappyView(ROOT);
		await listDjs(hv, 'a', 'b', 'c', 'd');

		const together = [
			{ trackName: 'Together', artist: 'Ninajirachi & Porter Robinson' },
			{ trackName: 'together', artist: 'Porter Robinson x NINAJIRACHI' },
			{ trackName: 'Together', artist: 'Porter Robinson feat. Ninajirachi' },
			{ trackName: 'Together', artists: [{ artistName: 'Porter Robinson' }, { artistName: 'Ninajirachi' }] }
		];

		for (const [i, dj] of ['a', 'b', 'c', 'd'].entries()) {
			await publishSet(hv, `did:plc:${dj}`, {
				tracks: [
					together[i]!,
					{ trackName: 'Duo', artist: 'Chase & Status' },
					{ trackName: 'Guest', artist: 'Status x Madeon' }
				]
			});
		}

		// Each is credited alone somewhere, and so is Madeon; nobody is credited as Chase or Status alone.
		await publishSet(hv, 'did:plc:a', {
			tracks: [
				{ trackName: 'Solo', artist: 'Ninajirachi' },
				{ trackName: 'Also Solo', artist: 'Porter Robinson' },
				{ trackName: 'Madeon Alone', artist: 'Madeon' }
			]
		});

		const charts = await query<Charts>(hv, 'getCharts');
		expect(charts.tracks.map((track) => [track.id, track.supports])).toEqual([
			['name:chase, status\nduo', 4],
			['name:madeon, status\nguest', 4],
			['name:ninajirachi, porter robinson\ntogether', 4]
		]);
		// Madeon alone is enough to split "Status x Madeon"; "Chase & Status" has neither alone.
		expect(charts.artists).toEqual([
			{ name: 'Chase & Status', supports: 4, djCount: 4 },
			{ name: 'Madeon', supports: 4, djCount: 4 },
			{ name: 'Ninajirachi', supports: 4, djCount: 4 },
			{ name: 'Porter Robinson', supports: 4, djCount: 4 },
			{ name: 'Status', supports: 4, djCount: 4 }
		]);
		const porter = await query<Artist>(hv, 'getArtist', { name: 'porter robinson' });
		expect(porter.artist).toEqual({ name: 'Porter Robinson', supports: 5, djCount: 4 });
		expect(porter.tracks.map((track) => track.plays.length)).toEqual([4, 1]);

		// A credit line's last name after the commas, "and" and all.
		await publishSet(hv, 'did:plc:a', { tracks: [{ trackName: 'Grime', artist: 'Kano, Ghetts, and Skepta' }] });
		expect((await query<Artist>(hv, 'getArtist', { name: 'skepta' })).artist).toMatchObject({ name: 'Skepta' });
	});
});

describe('who counts', () => {
	const hit = { trackName: 'Hit', artist: 'Ferrule' };

	const supports = async (hv: FakeHappyView) =>
		(await query<Charts>(hv, 'getCharts')).tracks.map((track) => track.supports);

	const ferrule = async (hv: FakeHappyView) => (await query<Artist>(hv, 'getArtist', { name: 'Ferrule' })).artist;

	it('counts a set once for the DJ who published it, whoever else it names', async () => {
		const hv = new FakeHappyView(ROOT);
		const crew = await listListing(hv, 'act', 'Crew', { people: ['did:plc:a', 'did:plc:b'] });
		await listDjs(hv, 'a', 'b', 'c', 'd');

		// A set credits its DJ alone, even one written when sets could say who they were played as.
		await publishSet(hv, 'did:plc:a', { tracks: [hit], playedAs: [crew, profileOf('did:plc:b')] });
		await publishSet(hv, 'did:plc:c', { tracks: [hit] });

		expect(await supports(hv)).toEqual([]);
		await publishSet(hv, 'did:plc:d', { tracks: [hit] });
		expect(await supports(hv)).toEqual([3]);
		expect(await ferrule(hv)).toEqual({ name: 'Ferrule', supports: 3, djCount: 3 });
		const { djs } = await query<Artist>(hv, 'getArtist', { name: 'Ferrule' });
		expect(djs.toSorted((x, y) => x.did.localeCompare(y.did))).toEqual([
			{ did: 'did:plc:a' },
			{ did: 'did:plc:c' },
			{ did: 'did:plc:d' }
		]);
	});

	it('counts nobody for being in an act or a party, only listed DJs', async () => {
		const hv = new FakeHappyView(ROOT);
		await listListing(hv, 'act', 'Crew', { people: ['did:plc:member'] });
		await listListing(hv, 'party', 'Late', { people: ['did:plc:host'] });
		await listDjs(hv, 'a', 'b', 'c');

		for (const dj of ['a', 'b', 'c', 'host', 'member']) await publishSet(hv, `did:plc:${dj}`, { tracks: [hit] });

		const actors = ['did:plc:a', 'did:plc:host', 'did:plc:member'];
		expect((await query<Sets>(hv, 'listSets', { actors })).sets).toHaveLength(1);
		expect(await supports(hv)).toEqual([3]);
		expect((await query<Artist>(hv, 'getArtist', { name: 'Ferrule' })).djs).toHaveLength(3);
	});

	it("stops counting a DJ's sets once they aren't listed, and doesn't show them", async () => {
		const hv = new FakeHappyView(ROOT);
		await listDjs(hv, 'a', 'b');
		const earlier = await listDj(hv, 'did:plc:c', 'C');
		const later = await listDj(hv, 'did:plc:d', 'D');

		for (const dj of ['a', 'b', 'c', 'd']) {
			await publishSet(hv, `did:plc:${dj}`, { location: address('Berlin'), tracks: [hit] });
		}

		const plays = async () =>
			(await query<Artist>(hv, 'getArtist', { name: 'Ferrule' })).tracks.flatMap((track) =>
				track.plays.map((play) => play.did)
			);

		expect(await supports(hv)).toEqual([4]);
		await remove(hv, earlier);
		await remove(hv, later);

		expect(await supports(hv)).toEqual([]);
		expect((await plays()).sort()).toEqual(['did:plc:a', 'did:plc:b']);
		expect((await query<Artist>(hv, 'getArtist', { name: 'Ferrule' })).djs.map((dj) => dj.did).sort()).toEqual([
			'did:plc:a',
			'did:plc:b'
		]);
		expect((await query<Charts>(hv, 'getCharts')).places).toEqual([{ city: 'Berlin', country: 'DE', count: 2 }]);
	});

	it("leaves out the sets of accounts the app says aren't active, and counts them again once it doesn't", async () => {
		const hv = new FakeHappyView(ROOT);
		await listDjs(hv, 'a', 'b', 'c');

		for (const dj of ['a', 'b', 'c']) await publishSet(hv, `did:plc:${dj}`, { tracks: [hit] });

		const inactive = ['did:plc:c'];
		const artist = await query<Artist>(hv, 'getArtist', { name: 'Ferrule', inactive });
		const { artists } = await query<{ artists: { djCount: number }[] }>(hv, 'searchArtists', { inactive });

		expect((await query<Charts>(hv, 'getCharts', { inactive })).tracks).toEqual([]);
		expect(artist.djs.map((dj) => dj.did).sort()).toEqual(['did:plc:a', 'did:plc:b']);
		expect(artists).toMatchObject([{ djCount: 2 }]);
		expect(await supports(hv)).toEqual([3]);
	});
});

describe('what counts', () => {
	it("keeps only sets played on a real day, and doesn't credit placeholders", async () => {
		const hv = new FakeHappyView(ROOT);
		await listDjs(hv, 'a');
		const loose = await publishSet(hv, 'did:plc:a', { date: '2026-9-1' });

		await publishSet(hv, 'did:plc:a', {
			tracks: [
				{ trackName: 'ID', artist: 'Ferrule' },
				{ trackName: 'Night Bus', artist: 'ID - ID' },
				{ trackName: 'Signal', artist: 'Unknown Artist' },
				{
					trackName: 'Compiled',
					artist: 'Various Artists',
					artists: [
						{ artistName: 'Various Artists', artistMbId: '89ad4ac3-39f7-470e-963a-56509c546377' },
						{ artistName: 'Someone', artistMbId: '125ec42a-7229-4250-afc5-e057484327fe' },
						{ artistName: 'Two Rooms' }
					]
				}
			]
		});

		expect(hv.logs).toEqual([`skipped ${loose.uri}: bad date or tracks`]);
		const { artists } = await query<{ artists: { name: string }[] }>(hv, 'searchArtists');
		expect(artists.map((artist) => artist.name)).toEqual(['Two Rooms']);
	});

	it('tells same-titled tracks apart by their artists when sets give no credit line', async () => {
		const hv = new FakeHappyView(ROOT);
		await listDjs(hv, 'a', 'b', 'c');

		for (const dj of ['a', 'b', 'c']) {
			await publishSet(hv, `did:plc:${dj}`, {
				tracks: [
					{ trackName: 'Intro', artists: [{ artistName: 'Ferrule' }] },
					{ trackName: 'Intro', artists: [{ artistName: 'Two Rooms' }] }
				]
			});
		}

		const charts = await query<Charts>(hv, 'getCharts');
		expect(charts.tracks.map((track) => [track.title, track.artists, track.supports])).toEqual([
			['Intro', [{ name: 'Ferrule' }], 3],
			['Intro', [{ name: 'Two Rooms' }], 3]
		]);
	});

	it('gives a play with only an ISRC the recording MBID its title has, when that ISRC is the title’s only one', async () => {
		const hv = new FakeHappyView(ROOT);
		await listDjs(hv, 'a', 'b', 'c');
		await publishSet(hv, 'did:plc:a', { tracks: [{ trackName: 'Glow', artist: 'Two Rooms', recordingMbId: mbid(1) }] });
		await publishSet(hv, 'did:plc:b', { tracks: [{ trackName: 'Glow', artist: 'Two Rooms', isrc: 'NLA112600087' }] });
		await publishSet(hv, 'did:plc:c', { tracks: [{ trackName: 'Glow', artist: 'Two Rooms' }] });

		expect((await query<Charts>(hv, 'getCharts')).tracks).toMatchObject([{ id: `mbid:${mbid(1)}`, supports: 3 }]);
	});
});

describe('getArtist and searchArtists', () => {
	const signal = (startSeconds?: number) => ({
		trackName: 'Signal Path',
		artist: 'Mira Okonkwo',
		artists: [{ artistName: 'Mira Okonkwo', artistMbId: mbid(7) }],
		startSeconds
	});

	const nightBus = {
		trackName: 'Night Bus',
		artist: 'Ferrule & Mira Okonkwo',
		artists: [{ artistName: 'Ferrule' }, { artistName: 'mira okonkwo' }]
	};

	async function network() {
		const hv = new FakeHappyView(ROOT);
		await listDjs(hv, 'a', 'b');

		const late = await publishSet(hv, 'did:plc:a', {
			date: '2026-09-26',
			kind: 'club',
			venue: 'Halle Nord',
			location: address('Berlin'),
			tracks: [nightBus, signal(300)]
		});

		const early = await publishSet(hv, 'did:plc:b', { date: '2026-09-12', tracks: [signal()] });
		const first = await publishSet(hv, 'did:plc:a', { date: '2026-09-01', tracks: [signal(), nightBus] });

		return { hv, late, early, first };
	}

	it("lists an artist's tracks by supports, with every play and the DJs who played them", async () => {
		const { hv, late, early, first } = await network();
		const result = await query<Artist>(hv, 'getArtist', { mbid: mbid(7) });

		expect(result.artist).toEqual({ name: 'Mira Okonkwo', mbid: mbid(7), supports: 3, djCount: 2 });
		expect(result.tracks.map(({ track, plays }) => [track.title, track.supports, plays])).toEqual([
			[
				'Signal Path',
				2,
				[
					{
						did: 'did:plc:a',
						startSeconds: 300,
						set: {
							...late,
							date: '2026-09-26',
							kind: 'club',
							venue: 'Halle Nord',
							location: address('Berlin'),
							trackCount: 2
						}
					},
					{ did: 'did:plc:b', set: { ...early, date: '2026-09-12', trackCount: 1 } },
					{ did: 'did:plc:a', set: { ...first, date: '2026-09-01', trackCount: 2 } }
				]
			],
			['Night Bus', 1, [expect.objectContaining({ did: 'did:plc:a' }), expect.objectContaining({ did: 'did:plc:a' })]]
		]);
		expect(result.tracks[1].track.artists).toEqual([{ name: 'Ferrule' }, { name: 'mira okonkwo' }]);
		expect(result.djs).toEqual([{ did: 'did:plc:a' }, { did: 'did:plc:b' }]);
	});

	it('finds an artist by either form of their MBID, or by a name sets give that MBID, and keeps the two apart', async () => {
		const { hv } = await network();
		const byMbid = await query<Artist>(hv, 'getArtist', { mbid: mbid(7) });

		expect(await query<Artist>(hv, 'getArtist', { mbid: `mbid:${mbid(7).toUpperCase()}` })).toEqual(byMbid);
		expect(await query<Artist>(hv, 'getArtist', { name: ' MIRA  okonkwo' })).toEqual(byMbid);
		const none = { tracks: [], djs: [] };
		expect(await query<Artist>(hv, 'getArtist', { name: 'Nobody' })).toEqual(none);
		expect(await query<Artist>(hv, 'getArtist', { mbid: mbid(8) })).toEqual(none);
		// A name that looks like an MBID is still a name, and a name isn't an MBID.
		expect(await query<Artist>(hv, 'getArtist', { name: mbid(7) })).toEqual(none);
		expect(await query<Artist>(hv, 'getArtist', { mbid: 'Mira Okonkwo' })).toEqual(none);
	});

	it('finds artists by part of their name in any case, most supported first', async () => {
		const { hv } = await network();
		const search = async (params: Params) => (await query<{ artists: unknown[] }>(hv, 'searchArtists', params)).artists;

		expect(await search({ q: 'RULE' })).toEqual([{ name: 'Ferrule', supports: 1, djCount: 1 }]);
		expect(await search({})).toEqual([
			{ name: 'Mira Okonkwo', mbid: mbid(7), supports: 3, djCount: 2 },
			{ name: 'Ferrule', supports: 1, djCount: 1 }
		]);
		expect(await search({ q: 'nobody' })).toEqual([]);
	});

	it("shows each play's own set when two DJs' sets share a record key", async () => {
		const hv = new FakeHappyView(ROOT);
		await listDjs(hv, 'a', 'b');
		const a = await publishSet(hv, 'did:plc:a', { tracks: [signal()] });
		const b = await publishSet(hv, 'did:plc:b', { tracks: [signal()] });
		// The sets are read by their DJs and record keys, which turns up DJ a's set at DJ b's record key too.
		const [, rkey] = /([^/]+)$/.exec(b.uri) ?? [];

		const crossed = await ingest(hv, 'did:plc:a', COLLECTION.djSet, rkey, {
			date: '2026-01-01',
			tracks: [{ trackName: 'Other', artist: 'Someone' }],
			createdAt: '2026-10-01T00:00:00.000Z'
		});

		const result = await query<Artist>(hv, 'getArtist', { mbid: mbid(7) });
		const sets = result.tracks.flatMap(({ plays }) => plays.map((play) => play.set.uri));
		expect(sets.toSorted()).toEqual([a.uri, b.uri].toSorted());
		expect(sets).not.toContain(crossed.uri);
	});
});

describe('profile and listing record scripts', () => {
	it("keeps every account's profile at the key self when the site can read it", async () => {
		const hv = new FakeHappyView(ROOT);
		const add = (did: string, record: JsonObject, rkey = 'self') => ingest(hv, did, COLLECTION.profile, rkey, record);

		const both = profileRecord('Ada', {
			performer: {
				genres: ['techno'],
				fees: [{ tier: 'emerging' }],
				mixes: [{ title: 'Boiler', url: 'https://mixes.test/boiler' }]
			},
			promoter: { cities: [{ city: 'Leipzig', country: 'DE' }] }
		});

		const valid = await add('did:plc:ada', both);
		const plain = await add('did:plc:bea', { ...profileRecord('Bea', {}), basics: { name: 'Bea' } });
		const otherKey = await add('did:plc:ada', both, 'other');
		const nameless = await add('did:plc:cy', { ...both, basics: {} });
		const stringly = await add('did:plc:di', profileRecord('Di', { performer: { genres: 'techno' } }));
		const badFee = await add('did:plc:ed', profileRecord('Ed', { performer: { fees: [{ tier: 2 }] } }));
		const legacy = await add('did:plc:fi', profileRecord('Fi', {}, { avatar: { cid: 'bafy', mimeType: 'image/png' } }));
		const cityless = await add('did:plc:gu', profileRecord('Gu', { promoter: { cities: [{ city: 'Leipzig' }] } }));
		const uris = [valid, plain, otherKey, nameless, stringly, badFee, legacy, cityless].map(({ uri }) => uri);
		const stored = async () => (await query<Records>(hv, 'getRecords', { uris })).records.map(({ uri }) => uri);

		expect(await stored()).toEqual([valid.uri, plain.uri]);
		expect(hv.logs).toEqual([
			`skipped ${nameless.uri}: no basics.name`,
			`skipped ${stringly.uri}: bad genres`,
			`skipped ${badFee.uri}: bad fees`,
			`skipped ${legacy.uri}: bad avatar`,
			`skipped ${cityless.uri}: bad promoter`
		]);

		await remove(hv, valid.uri);
		expect(await stored()).toEqual([plain.uri]);
	});

	it("keeps only the root's DJ listings, each keyed by the DJ it names", async () => {
		const hv = new FakeHappyView(ROOT);
		const createdAt = '2026-01-01T00:00:00.000Z';

		const list = (did: string, rkey: string, subject: string) =>
			ingest(hv, did, COLLECTION.listingProfile, rkey, { subject, createdAt });

		const kept = await list(ROOT, 'did:plc:ada', 'did:plc:ada');
		const misKeyed = await list(ROOT, 'did:plc:bea', 'did:plc:ada');
		const squatter = await list('did:plc:stranger', 'did:plc:ada', 'did:plc:ada');
		const uris = [kept, misKeyed, squatter].map(({ uri }) => uri);

		expect((await query<Records>(hv, 'getRecords', { uris })).records.map(({ uri }) => uri)).toEqual([kept.uri]);
	});

	it("keeps the root's act, party and venue listings when the directory can read them", async () => {
		const hv = new FakeHappyView(ROOT);
		const people = [{ did: 'did:plc:ada', role: 'member' }];

		const valid = {
			kind: 'party',
			name: 'Late',
			people,
			fields: { anything: true },
			updatedAt: '2026-01-01T00:00:00.000Z'
		};

		const list = (rkey: string, record: JsonObject, did = ROOT) => ingest(hv, did, COLLECTION.listing, rkey, record);

		const act = await list('3kact', { ...valid, kind: 'act', fields: { form: 'duo' } });
		const party = await list('3kparty', { ...valid, people: [], managers: ['did:plc:bea'] });
		const venue = await list('3kvenue', { ...valid, kind: 'venue' });
		const squatter = await list('3ksquat', valid, 'did:plc:stranger');
		const unknownKind = await list('3kkind', { ...valid, kind: 'label' });
		const nameless = await list('3kname', { ...valid, name: 7 });
		const roleless = await list('3krole', { ...valid, people: [{ did: 'did:plc:ada' }] });
		const undated = await list('3kdate', { ...valid, updatedAt: 1 });
		const uris = [act, party, venue, squatter, unknownKind, nameless, roleless, undated].map(({ uri }) => uri);
		const stored = async () => (await query<Records>(hv, 'getRecords', { uris })).records.map(({ uri }) => uri);

		expect(await stored()).toEqual([act.uri, party.uri, venue.uri]);
		expect(hv.logs).toEqual([
			`skipped ${squatter.uri}: not the root`,
			`skipped ${unknownKind.uri}: unknown kind`,
			`skipped ${nameless.uri}: no name`,
			`skipped ${roleless.uri}: bad people`,
			`skipped ${undated.uri}: bad updatedAt`
		]);

		// Unlisting takes it out.
		await remove(hv, party.uri);
		expect(await stored()).toEqual([act.uri, venue.uri]);
	});
});

describe('searchProjects', () => {
	it('searches by text, distance, genre family, filters, and sorts', async () => {
		const hv = new FakeHappyView(ROOT);
		await publish(hv, {
			name: 'Deep Current',
			genres: ['deep house'],
			fees: [{ tier: 'emerging' }],
			formats: ['vinyl'],
			setTypes: ['warmup']
		});
		await publish(hv, {
			name: 'Iron Pulse',
			genres: ['hard techno'],
			location: { city: 'Hamburg', country: 'DE', ...HAMBURG }
		});
		await publish(hv, { name: 'No Coords', genres: ['house'], location: { city: 'Somewhere', country: 'US' } });
		const search = (params: Params) => query<Page>(hv, 'searchProjects', params);
		const byTier = async (feeTiers: string | string[]) => names(await search({ feeTiers, sort: 'name' }));

		expect(names(await search({ q: 'current' }))).toEqual(['Deep Current']);
		expect((await search({ q: 'zzz' })).total).toBe(0);
		expect(names(await search({ genres: 'house' })).sort()).toEqual(['Deep Current', 'No Coords']);
		const near = await search({ latE6: 52_520_000, lngE6: 13_400_000, radiusKm: 50 });
		expect(names(near)).toEqual(['Deep Current']);
		expect(near.projects[0].distanceM).toBeLessThan(1000);
		const wide = await search({ latE6: 52_520_000, lngE6: 13_400_000, radiusKm: 400, sort: 'distance' });
		expect(names(wide)).toEqual(['Deep Current', 'Iron Pulse']);
		expect(await byTier('emerging')).toEqual(['Deep Current']);
		expect((await search({ formats: 'vinyl', setTypes: ['warmup'] })).total).toBe(1);
		expect((await search({ country: 'us' })).total).toBe(1);
		expect((await search({ unclaimed: true })).total).toBe(3);
		expect(names(await search({ sort: 'name', limit: 2, cursor: '2' }))).toEqual(['No Coords']);

		// Any fee level's tier matches, and so does the one fee of a record written before fee levels.
		await publish(hv, { name: 'Two Rates', fees: [{ tier: 'community' }, { label: 'Festivals', tier: 'headliner' }] });
		await publish(hv, { name: 'Old Record', fee: { tier: 'headliner' } });
		expect(await byTier('headliner')).toEqual(['Old Record', 'Two Rates']);
		expect(await byTier('community')).toEqual(['Two Rates']);
		expect(await byTier(['emerging', 'community'])).toEqual(['Deep Current', 'Two Rates']);
		expect(await byTier('established')).toEqual([]);
	});

	it('shows active projects unless asked for a status or inactive ones, and filters by kind and manager', async () => {
		const hv = new FakeHappyView(ROOT);
		await publish(hv, { name: 'Shown', kind: 'duo' }, { managers: ['did:plc:dj'] });
		await publish(hv, { name: 'Hidden' }, { status: 'hidden', managers: ['did:plc:dj'] });
		await publish(hv, { name: 'Archived' }, { status: 'archived' });
		const search = async (params: Params) => names(await query<Page>(hv, 'searchProjects', params));

		expect(await search({})).toEqual(['Shown']);
		expect(await search({ includeInactive: true })).toEqual(['Archived', 'Hidden', 'Shown']);
		expect(await search({ status: 'hidden' })).toEqual(['Hidden']);
		expect(await search({ includeInactive: true, kinds: ['duo', 'group'] })).toEqual(['Shown']);
		expect(await search({ includeInactive: true, manager: 'did:plc:dj', sort: 'name' })).toEqual(['Hidden', 'Shown']);
		expect(await search({ includeInactive: true, unclaimed: true })).toEqual(['Archived']);
		// HappyView refuses a list longer than the lexicon's maxLength, 10 kinds.
		const kinds = [...Array.from({ length: 10 }, (_, i) => `kind${i}`), 'duo'];
		expect((await call(hv, 'searchProjects', { kinds })).status).toBe(400);
		expect(await search({ kinds: kinds.slice(1) })).toEqual(['Shown']);
	});

	it('matches every word as a word prefix and ranks name over other fields', async () => {
		const hv = new FakeHappyView(ROOT);
		await publish(hv, { name: 'Pulsewidth', tagline: 'Late night techno' });
		await publish(hv, { name: 'Night Shift', bio: 'Pulse driven sets' });
		await publish(hv, { name: 'Impulse', genres: ['minimal'] });
		await publish(hv, { name: 'Elsewhere', location: { city: 'Leipzig', region: 'Saxony', country: 'DE' } });
		const search = async (q: string) => names(await query<Page>(hv, 'searchProjects', { q }));

		expect(await search('puls')).toEqual(['Pulsewidth', 'Night Shift']);
		// Pulsewidth: night in the tagline (4) and pulse in the name (10). Night Shift: 10 and 1 (bio).
		expect(await search('NIGHT pulse')).toEqual(['Pulsewidth', 'Night Shift']);
		expect(await search('pulse ambient')).toEqual([]);
		expect(await search('minimal')).toEqual(['Impulse']);
		expect(await search('saxo')).toEqual(['Elsewhere']);
		expect(await search('...')).toEqual(['Elsewhere', 'Impulse', 'Night Shift', 'Pulsewidth']);
	});

	it('sorts newest first by default and pages with a cursor', async () => {
		const hv = new FakeHappyView(ROOT);

		for (const name of ['One', 'Two', 'Three']) await publish(hv, { name });
		const first = await query<Page>(hv, 'searchProjects', { limit: 2 });
		expect(first).toMatchObject({ total: 3, cursor: '2' });
		expect(names(first)).toEqual(['Three', 'Two']);
		const last = await query<Page>(hv, 'searchProjects', { limit: 2, cursor: first.cursor ?? '' });
		expect(last.cursor).toBeUndefined();
		expect(names(last)).toEqual(['One']);
		expect(names(await query<Page>(hv, 'searchProjects', { limit: 60, cursor: 'nonsense' }))).toEqual([
			'Three',
			'Two',
			'One'
		]);
		// HappyView refuses a limit past the lexicon's maximum, 60.
		expect((await call(hv, 'searchProjects', { limit: 99 })).status).toBe(400);
	});
});

describe('searchPerformers', () => {
	const search = (hv: FakeHappyView, params: Params = {}) => query<PerformerPage>(hv, 'searchPerformers', params);

	it('finds the DJs staff list whose performer section is on, newest listed first', async () => {
		const hv = new FakeHappyView(ROOT);
		// An act's, a party's or a venue's listing isn't a performer the directory lists.
		await listListing(hv, 'act', 'Crew');
		await listListing(hv, 'party', 'Party');
		await listListing(hv, 'venue', 'Venue');
		const ada = await listDj(hv, 'did:plc:ada', 'Ada', undefined, undefined, '2026-01-01T00:00:00.000Z');
		await listDj(hv, 'did:plc:pro', 'Promoter Only', { promoter: {} });
		await ingest(hv, 'did:plc:unlisted', COLLECTION.profile, 'self', profileRecord('Unlisted'));
		await ingest(hv, 'did:plc:squat', COLLECTION.profile, 'self', profileRecord('Squatter'));

		await ingest(hv, 'did:plc:stranger', COLLECTION.listingProfile, 'did:plc:squat', {
			subject: 'did:plc:squat',
			createdAt: '2099-01-01T00:00:00.000Z'
		});
		await listDj(hv, 'did:plc:late', 'Late', undefined, undefined, '2099-01-01T00:00:00.000Z');

		const page = await search(hv);
		expect(performerNames(page)).toEqual(['Late', 'Ada']);
		expect(page.performers[1]).toEqual({
			profile: {
				uri: profileOf('did:plc:ada'),
				cid: expect.any(String),
				record: { $type: COLLECTION.profile, ...profileRecord('Ada') },
				listing: ada,
				genres: []
			}
		});
		expect(performerNames(await search(hv, { sort: 'name' }))).toEqual(['Ada', 'Late']);
		expect(await search(hv, { limit: 1 })).toMatchObject({ total: 2, cursor: '1' });
		expect(performerNames(await search(hv, { limit: 1, cursor: '1' }))).toEqual(['Ada']);

		// Unlisting takes a DJ out.
		await remove(hv, ada);
		expect(performerNames(await search(hv))).toEqual(['Late']);
	});

	it('filters by kind: a DJ is solo, and no act of any form is found', async () => {
		const hv = new FakeHappyView(ROOT);
		await listListing(hv, 'act', 'Alias', { record: { fields: { form: 'alias' } } });
		await listListing(hv, 'act', 'Group', { record: { fields: { form: 'group' } } });
		await listDj(hv, 'did:plc:ada', 'Ada');
		const find = async (kinds: string[]) => performerNames(await search(hv, { kinds, sort: 'name' }));

		expect(await find(['solo'])).toEqual(['Ada']);
		expect(await find(['group'])).toEqual([]);
		expect(await find(['solo', 'group'])).toEqual(['Ada']);
		expect(await find(['collective'])).toEqual([]);
		// HappyView refuses a list longer than the lexicon's maxLength, 10 kinds.
		const kinds = [...Array.from({ length: 10 }, (_, i) => `kind${i}`), 'group'];
		expect((await call(hv, 'searchPerformers', { kinds })).status).toBe(400);
	});

	it('searches DJs by text, distance, genre family, filters, and fee tiers', async () => {
		const hv = new FakeHappyView(ROOT);
		await listPerformer(hv, {
			name: 'Deep Current',
			genres: ['deep house'],
			fees: [{ tier: 'emerging' }],
			formats: ['vinyl'],
			setTypes: ['warmup']
		});
		await listPerformer(hv, {
			name: 'Iron Pulse',
			genres: ['hard techno'],
			location: { city: 'Hamburg', country: 'DE', ...HAMBURG }
		});
		await listPerformer(hv, { name: 'No Coords', genres: ['house'], location: { city: 'Somewhere', country: 'US' } });
		const find = (params: Params) => search(hv, params);
		const names = async (params: Params) => performerNames(await find({ sort: 'name', ...params }));

		expect(await names({ q: 'current' })).toEqual(['Deep Current']);
		expect((await find({ q: 'zzz' })).total).toBe(0);
		expect(await names({ genres: 'house' })).toEqual(['Deep Current', 'No Coords']);
		const near = await find({ latE6: 52_520_000, lngE6: 13_400_000, radiusKm: 50 });
		expect(performerNames(near)).toEqual(['Deep Current']);
		expect(distanceOf(near.performers[0])).toBeLessThan(1000);
		const wide = await find({ latE6: 52_520_000, lngE6: 13_400_000, radiusKm: 400, sort: 'distance' });
		expect(performerNames(wide)).toEqual(['Deep Current', 'Iron Pulse']);
		expect((await find({ formats: 'vinyl', setTypes: ['warmup'] })).total).toBe(1);
		expect((await find({ country: 'us' })).total).toBe(1);
		expect(await names({ limit: 2, cursor: '2' })).toEqual(['No Coords']);

		// Any public fee level's tier matches.
		await listPerformer(hv, {
			name: 'Two Rates',
			fees: [{ tier: 'community' }, { label: 'Festivals', tier: 'headliner' }]
		});
		expect(await names({ feeTiers: 'emerging' })).toEqual(['Deep Current']);
		expect(await names({ feeTiers: 'headliner' })).toEqual(['Two Rates']);
		expect(await names({ feeTiers: ['emerging', 'community'] })).toEqual(['Deep Current', 'Two Rates']);
		expect(await names({ feeTiers: 'established' })).toEqual([]);
	});

	it('matches every word as a word prefix and ranks name over other fields', async () => {
		const hv = new FakeHappyView(ROOT);
		await listPerformer(hv, { name: 'Pulsewidth', tagline: 'Late night techno' });
		await listPerformer(hv, { name: 'Night Shift', bio: 'Pulse driven sets' });
		await listPerformer(hv, { name: 'Impulse', genres: ['minimal'] });
		await listPerformer(hv, { name: 'Elsewhere', location: { city: 'Leipzig', region: 'Saxony', country: 'DE' } });
		const find = async (q: string) => performerNames(await search(hv, { q }));

		expect(await find('puls')).toEqual(['Pulsewidth', 'Night Shift']);
		// Pulsewidth: night in the tagline (4) and pulse in the name (10). Night Shift: 10 and 1 (bio).
		expect(await find('NIGHT pulse')).toEqual(['Pulsewidth', 'Night Shift']);
		expect(await find('pulse ambient')).toEqual([]);
		expect(await find('minimal')).toEqual(['Impulse']);
		expect(await find('saxo')).toEqual(['Elsewhere']);
		expect(performerNames(await search(hv, { q: '...', sort: 'name' }))).toEqual([
			'Elsewhere',
			'Impulse',
			'Night Shift',
			'Pulsewidth'
		]);
	});

	it('sorts newest listed first by default and pages with a cursor', async () => {
		const hv = new FakeHappyView(ROOT);

		for (const [i, name] of ['One', 'Two', 'Three'].entries())
			await listDj(hv, `did:plc:${name.toLowerCase()}`, name, undefined, undefined, `2026-0${i + 1}-01T00:00:00.000Z`);
		const first = await search(hv, { limit: 2 });
		expect(first).toMatchObject({ total: 3, cursor: '2' });
		expect(performerNames(first)).toEqual(['Three', 'Two']);
		const last = await search(hv, { limit: 2, cursor: first.cursor ?? '' });
		expect(last.cursor).toBeUndefined();
		expect(performerNames(last)).toEqual(['One']);
		expect(performerNames(await search(hv, { limit: 60, cursor: 'nonsense' }))).toEqual(['Three', 'Two', 'One']);
		// HappyView refuses a limit past the lexicon's maximum, 60.
		expect((await call(hv, 'searchPerformers', { limit: 99 })).status).toBe(400);
	});

	it('orders names by their UTF-8 bytes, whatever their case, then by URI', async () => {
		const hv = new FakeHappyView(ROOT);
		await listDj(hv, 'did:plc:beta', 'Beta');
		await listDj(hv, 'did:plc:alpha', 'alpha');
		await listDj(hv, 'did:plc:nova', 'Nova');
		await listDj(hv, 'did:plc:caps', 'NOVA');
		await listDj(hv, 'did:plc:zed', 'Twin');
		await listDj(hv, 'did:plc:twin', 'Twin');
		// U+1F600 is past U+FF21 in UTF-8, and before it in UTF-16.
		await listDj(hv, 'did:plc:smile', '😀');
		await listDj(hv, 'did:plc:wide', 'Ａ');

		const { performers } = await search(hv, { sort: 'name' });

		expect(performers.map((found) => [nameOf(found), found.profile.uri])).toEqual([
			['alpha', profileOf('did:plc:alpha')],
			['Beta', profileOf('did:plc:beta')],
			['NOVA', profileOf('did:plc:caps')],
			['Nova', profileOf('did:plc:nova')],
			['Twin', profileOf('did:plc:twin')],
			['Twin', profileOf('did:plc:zed')],
			['Ａ', profileOf('did:plc:wide')],
			['😀', profileOf('did:plc:smile')]
		]);
	});

	it('filters and ranks DJs by the genres they play most when their profile names none', async () => {
		const hv = new FakeHappyView(ROOT);
		const at = (place: JsonObject) => ({ location: { country: 'DE', ...place } });

		await listDj(hv, 'did:plc:ada', 'Deep Ada', {
			performer: {
				tagline: 'Late night grooves',
				genres: ['deep house'],
				formats: ['vinyl'],
				setTypes: ['warmup'],
				fees: [{ tier: 'emerging' }]
			}
		});
		await listDj(hv, 'did:plc:bea', 'Bea', { performer: {} }, at({ city: 'Munich', ...MUNICH }));

		await ingest(hv, 'did:plc:bea', COLLECTION.djProfile, 'self', {
			genres: [
				{ name: 'Techno', share: 60 },
				{ name: 'Ambient', share: 20 }
			]
		});
		// Genres the performer section names come first.
		await listDj(hv, 'did:plc:cy', 'Cy', { performer: { genres: ['disco'] } }, at({ city: 'Potsdam', ...POTSDAM }));
		await ingest(hv, 'did:plc:cy', COLLECTION.djProfile, 'self', { genres: [{ name: 'Techno', share: 90 }] });
		// DJ stats are kept as written, so genres in another shape are passed over, and a DJ can leave out a place.
		await listDj(hv, 'did:plc:di', 'Di', { performer: {} }, { location: undefined });
		await ingest(hv, 'did:plc:di', COLLECTION.djProfile, 'self', { genres: 'techno' });
		await listPerformer(hv, { name: 'Iron Pulse', genres: ['hard techno'], ...at({ city: 'Hamburg', ...HAMBURG }) });
		const find = async (params: Params) => performerNames(await search(hv, params));

		expect(await find({ genres: 'house' })).toEqual(['Deep Ada']);
		expect(await find({ genres: 'techno', sort: 'name' })).toEqual(['Bea', 'Iron Pulse']);
		expect(await find({ q: 'ambient' })).toEqual(['Bea']);
		expect(await find({ q: 'NIGHT deep' })).toEqual(['Deep Ada']);
		expect(await find({ feeTiers: ['emerging'] })).toEqual(['Deep Ada']);
		expect(await find({ formats: 'vinyl', setTypes: 'warmup' })).toEqual(['Deep Ada']);
		expect(await find({ country: 'de', sort: 'name' })).toEqual(['Bea', 'Cy', 'Deep Ada', 'Iron Pulse']);
		expect(await find({ sort: 'name' })).toEqual(['Bea', 'Cy', 'Deep Ada', 'Di', 'Iron Pulse']);

		const near = await search(hv, { ...BERLIN, radiusKm: 700 });
		expect(performerNames(near)).toEqual(['Deep Ada', 'Cy', 'Iron Pulse', 'Bea']);
		expect(near.performers[0]).toMatchObject({ profile: { distanceM: 0 } });
		expect((await search(hv, { q: 'bea' })).performers).toMatchObject([{ profile: { genres: ['Techno', 'Ambient'] } }]);
	});

	it("leaves out a listed DJ the app says isn't active", async () => {
		const hv = new FakeHappyView(ROOT);
		await listDj(hv, 'did:plc:ada', 'Ada');
		await listDj(hv, 'did:plc:bea', 'Bea');
		const find = async (params: Params = {}) => performerNames(await search(hv, { sort: 'name', ...params }));

		expect(await find({ inactive: 'did:plc:ada' })).toEqual(['Bea']);
		expect(await find()).toEqual(['Ada', 'Bea']);
	});

	it('breaks ties by name as written, then by URI, and keeps tied ranks newest first', async () => {
		const hv = new FakeHappyView(ROOT);
		const techno = { performer: { genres: ['techno'] } };
		await listDj(hv, 'did:plc:up', 'Ada', techno);
		await listDj(hv, 'did:plc:low', 'ada');
		await listDj(hv, 'did:plc:bz', 'Bo', techno);
		await listDj(hv, 'did:plc:bo', 'Bo', undefined, { location: undefined });

		const find = async (params: Params) =>
			(await search(hv, params)).performers.map((found) => `${didOf(found.profile.uri)} ${nameOf(found)}`);

		// 'A' sorts before 'a', and did:plc:bo's profile before did:plc:bz's.
		expect(await find({ sort: 'name' })).toEqual([
			'did:plc:up Ada',
			'did:plc:low ada',
			'did:plc:bo Bo',
			'did:plc:bz Bo'
		]);
		// Both play techno, which ranks them alike.
		expect(await find({ q: 'techno' })).toEqual(['did:plc:bz Bo', 'did:plc:up Ada']);
		// A DJ without a place is still found by name.
		expect(await find({ q: 'bo' })).toEqual(['did:plc:bo Bo', 'did:plc:bz Bo']);
		// Without a place, nobody is nearer, so distance keeps newest listed first.
		expect(await find({ sort: 'distance' })).toEqual([
			'did:plc:bo Bo',
			'did:plc:bz Bo',
			'did:plc:low ada',
			'did:plc:up Ada'
		]);
	});

	it('leaves out performers past the radius, blank or repeated genres, and genres past the twelfth', async () => {
		const hv = new FakeHappyView(ROOT);
		// Inside the box SQL narrows by first, but 56 km from Berlin.
		const corner = { city: 'Corner', country: 'DE', latE6: 52_870_000, lngE6: 14_000_000 };
		await listDj(hv, 'did:plc:bea', 'Bea', { performer: {} });
		await listPerformer(hv, { name: 'Corner', location: corner });
		await listPerformer(hv, {
			name: 'Many',
			genres: [...Array.from({ length: 12 }, (_, i) => `style ${i}`), 'techno']
		});

		// DJ stats are kept as written, so shares in another shape are passed over.
		await ingest(hv, 'did:plc:bea', COLLECTION.djProfile, 'self', {
			genres: ['Techno', { name: 5 }, { name: 'Ambient', share: 20 }]
		});

		expect(performerNames(await search(hv, { ...BERLIN, radiusKm: 50 }))).toEqual(['Many', 'Bea']);
		expect(performerNames(await search(hv, { genres: ['  ', 'Techno', 'techno'], sort: 'name' }))).toEqual(['Corner']);
		expect((await search(hv, { q: 'bea' })).performers).toMatchObject([{ profile: { genres: ['Ambient'] } }]);
	});
});

describe('matchPerformers', () => {
	/** The candidate the scoring tests start from. */
	const candidate: JsonObject = {
		genres: ['techno'],
		location: { city: 'Berlin', country: 'DE', ...BERLIN },
		travel: { radiusKm: 50 },
		fees: [{ tier: 'emerging' }],
		capacity: { min: 100, max: 800 },
		setTypes: ['peak'],
		formats: ['vinyl']
	};

	const unlocated = { location: { city: 'Berlin', country: 'DE' } };

	type Matches = { matches: Match[] };

	/** Scores one DJ against a show: the only performer in a fresh directory, counted even out of range. */
	async function score(params: Params, performer: PerformerFields = {}): Promise<Match> {
		const hv = new FakeHappyView(ROOT);
		await listPerformer(hv, { ...candidate, ...performer });
		const { matches } = await query<Matches>(hv, 'matchPerformers', { includeOutOfRange: true, ...params });

		expect(matches).toHaveLength(1);

		return matches[0];
	}

	it('gives a perfect local match a perfect score', async () => {
		const result = await score({
			...BERLIN,
			radiusKm: 30,
			genres: 'techno',
			budgetTier: 'emerging',
			capacity: 300,
			setType: 'peak',
			formats: 'vinyl'
		});

		expect(result).toMatchObject({
			score: 100,
			inRange: true,
			reasons: [
				{ code: 'plays', genres: ['techno'] },
				{ code: 'local' },
				{ code: 'fitsBudget' },
				{ code: 'fitsRoom' },
				{ code: 'setType', setType: 'peak' },
				{ code: 'formats', formats: ['vinyl'] }
			],
			warnings: []
		});
		expect(distanceOf(result.performer)).toBe(0);
	});

	it('is neutral on criteria that are not specified', async () => {
		const result = await score({ radiusKm: 50 }, unlocated);
		expect(result).toMatchObject({ score: 100, reasons: [], warnings: [] });
		expect(distanceOf(result.performer)).toBeUndefined();
	});

	it('decays with distance and marks far performers out of range unless they travel', async () => {
		const near = await score({ ...BERLIN, radiusKm: 50 }, { location: { city: 'Potsdam', country: 'DE', ...POTSDAM } });
		// What the haversine makes of Berlin to Potsdam: 27.19121258777598 km.
		expect(distanceOf(near.performer)).toBe(27_191);
		expect(near).toMatchObject({ inRange: true, breakdown: { distance: 78 } });

		const munich = { city: 'Munich', country: 'DE', ...MUNICH };
		const far = await score({ ...BERLIN, radiusKm: 50 }, { location: munich, travel: { radiusKm: 100 } });
		expect(far).toMatchObject({ inRange: false, breakdown: { distance: 0 }, warnings: [{ code: 'outOfRange' }] });

		const traveller = await score({ ...BERLIN, radiusKm: 50 }, { location: munich, travel: { radiusKm: 1000 } });
		expect(traveller).toMatchObject({ inRange: true, breakdown: { distance: 50 }, reasons: [{ code: 'travels' }] });

		const unknown = await score({ ...BERLIN, radiusKm: 50 }, unlocated);
		expect(unknown).toMatchObject({ breakdown: { distance: 30 }, warnings: [{ code: 'locationUnknown' }] });
	});

	it('scores budget by the cheapest public fee tier', async () => {
		const budget = async (tiers: string[], budgetTier = 'established') =>
			(await score({ radiusKm: 10, budgetTier }, { fees: tiers.map((tier) => ({ label: 'Clubs', tier })) })).breakdown
				.budget;

		expect(await budget(['established'])).toBe(100);
		expect(await budget(['emerging'])).toBe(90);
		expect(await budget(['headliner'])).toBe(35);
		expect(await budget([])).toBe(60);
		expect(await budget(['headliner'], 'community')).toBe(0);
		// The cheapest level counts: a performer fits a budget when any of its levels does.
		expect(await budget(['headliner', 'established', 'nonsense'])).toBe(100);
		expect(await budget(['nonsense'])).toBe(60);
		// The profile record script reads an empty JSON object as an empty list, so it keeps one as written.
		expect((await score({ budgetTier: 'established' }, { fees: {} })).breakdown.budget).toBe(60);
	});

	it('scores capacity, set type, and format fit', async () => {
		expect((await score({ capacity: 1200 })).breakdown.capacity).toBe(50);
		expect((await score({ capacity: 5000 })).breakdown.capacity).toBe(20);
		expect((await score({ capacity: 20 })).warnings).toContainEqual({ code: 'smallerRoom' });
		expect((await score({ capacity: 100 }, { capacity: undefined })).breakdown.capacity).toBe(60);
		// A room with only a smallest or only a biggest size fits anything on its open side.
		expect((await score({ capacity: 20 }, { capacity: { max: 800 } })).breakdown.capacity).toBe(100);
		expect((await score({ capacity: 50_000 }, { capacity: { min: 100 } })).breakdown.capacity).toBe(100);
		expect((await score({ setType: 'closing' })).breakdown.setType).toBe(50);
		expect((await score({ setType: 'closing' }, { setTypes: [] })).breakdown.setType).toBe(60);
		expect((await score({ formats: 'cdj' })).breakdown.format).toBe(40);
		expect((await score({ formats: 'cdj' }, { formats: [] })).breakdown.format).toBe(60);
	});

	it('warns when genres do not overlap, which costs the genre weight', async () => {
		const result = await score({ radiusKm: 10, genres: 'reggaeton' });
		expect(result).toMatchObject({ score: 60, breakdown: { genre: 0 }, warnings: [{ code: 'noGenreOverlap' }] });
	});

	it('explains a mixed match with notes', async () => {
		const result = await score(
			{
				...BERLIN,
				radiusKm: 50,
				genres: ['house', 'techno'],
				budgetTier: 'community',
				capacity: 5000,
				setType: 'peak',
				formats: ['cdj', 'vinyl']
			},
			{ location: { city: 'Potsdam', country: 'DE', ...POTSDAM }, fees: [{ tier: 'headliner' }] }
		);

		expect(result.reasons).toEqual([
			{ code: 'plays', genres: ['techno'] },
			{ code: 'nearby', distanceM: 27_191 },
			{ code: 'setType', setType: 'peak' },
			{ code: 'formats', formats: ['vinyl'] }
		]);
		expect(result.warnings).toEqual([{ code: 'wellAboveBudget' }, { code: 'biggerRoom' }]);
		expect((await score({ genres: 'house' })).reasons).toEqual([{ code: 'adjacentSound' }]);
		expect((await score({ budgetTier: 'community' })).warnings).toEqual([{ code: 'aboveBudget' }]);
		expect((await score({ capacity: 300, setType: 'warmup' })).reasons).toEqual([{ code: 'fitsRoom' }]);
		expect((await score({ budgetTier: 'headliner' })).reasons).toEqual([{ code: 'fitsBudget' }]);
		expect((await score({ formats: 'cdj' })).warnings).toEqual([{ code: 'differentSetup' }]);
	});

	it.each([
		['exact genres, any case', 'techno', 'Techno', 100],
		["a family's headline genre and a subgenre", 'house', 'deep house', 75],
		['two subgenres of one family', 'deep house', 'tech house', 60],
		['neighbouring families', 'house', 'disco', 30],
		['unrelated families', 'techno', 'reggaeton', 0],
		['an unknown genre', 'vaporwave', 'techno', 0],
		['an unknown genre and itself', 'vaporwave', 'vaporwave', 100],
		['a family by id', 'bass', 'dubstep', 75],
		['an alias', 'garage', '2-step', 75]
	])('scores %s', async (_case, wanted, offered, genre) => {
		expect((await score({ genres: wanted }, { genres: [offered] })).breakdown.genre).toBe(genre);
	});

	it('averages the best match per wanted genre and reports strong matches', async () => {
		const result = await score({ genres: ['techno', 'house'] }, { genres: ['hard techno', 'disco'] });
		// (0.75 + 0.3) / 2
		expect(result.breakdown.genre).toBe(53);
		expect(result.reasons).toEqual([{ code: 'plays', genres: ['hard techno'] }]);
		expect((await score({ genres: 'house' }, { genres: [] })).breakdown.genre).toBe(0);
	});

	it('ranks listed DJs, drops out-of-range ones, and limits results', async () => {
		const hv = new FakeHappyView(ROOT);
		const { location, ...section } = candidate;
		await listPerformer(hv, { ...candidate, name: 'Disco', genres: ['disco'] });
		await listDj(hv, 'did:plc:techno', 'Techno', { performer: section }, { location });
		await listPerformer(hv, {
			...candidate,
			name: 'Far',
			location: { city: 'Munich', country: 'DE', ...MUNICH },
			travel: undefined
		});
		// An act's or a party's listing isn't a performer.
		await listListing(hv, 'act', 'Crew');
		await listListing(hv, 'party', 'Party');
		const show = { ...BERLIN, radiusKm: 40, genres: 'techno' };

		const match = async (params: Params) =>
			(await query<Matches>(hv, 'matchPerformers', params)).matches.map((result) => nameOf(result.performer));

		expect(await match(show)).toEqual(['Techno', 'Disco']);
		// Far still plays techno (75), which beats Disco's nearby but unrelated sound (60).
		expect(await match({ ...show, includeOutOfRange: true })).toEqual(['Techno', 'Far', 'Disco']);
		expect(await match({ radiusKm: 40, limit: 1 })).toHaveLength(1);
	});

	it("leaves out a listed DJ the app says isn't active", async () => {
		const hv = new FakeHappyView(ROOT);
		await listDj(hv, 'did:plc:ada', 'Ada');
		await listDj(hv, 'did:plc:bea', 'Bea');

		const match = async (params: Params = {}) =>
			(await query<Matches>(hv, 'matchPerformers', params)).matches.map((result) => nameOf(result.performer));

		expect(await match({ inactive: 'did:plc:ada' })).toEqual(['Bea']);
		expect((await match()).toSorted()).toEqual(['Ada', 'Bea']);
	});

	it('matches a DJ by the genres they play most when their profile names none', async () => {
		const hv = new FakeHappyView(ROOT);
		await listDj(hv, 'did:plc:bea', 'Bea', { performer: {} });
		await ingest(hv, 'did:plc:bea', COLLECTION.djProfile, 'self', { genres: [{ name: 'Techno', share: 60 }] });

		const [result] = (await query<Matches>(hv, 'matchPerformers', { genres: 'techno' })).matches;
		expect(result).toMatchObject({
			breakdown: { genre: 100 },
			performer: { profile: { uri: profileOf('did:plc:bea'), genres: ['Techno'] } }
		});
	});

	it('takes 50 km without a radius and 1 km for one under it, though the lexicon gives a radius of at least 1', async () => {
		const hv = new FakeHappyView(ROOT);
		// 30 km and 500 m east of Berlin's centre.
		await listPerformer(hv, {
			name: 'East',
			location: { city: 'Berlin', country: 'DE', ...BERLIN, lngE6: BERLIN.lngE6 + 440_000 }
		});
		await listPerformer(hv, {
			name: 'Close',
			location: { city: 'Berlin', country: 'DE', ...BERLIN, lngE6: BERLIN.lngE6 + 7_400 }
		});

		const names = async (input: JsonObject) => {
			// SAFETY: the script answers with matchPerformers' output, as the query tests above read it.
			const { matches } = (await hv.rawQuery(DIRECTORY.matchPerformers, input)) as Matches;

			return matches.map((result) => nameOf(result.performer));
		};

		expect(await names({ ...BERLIN })).toEqual(['Close', 'East']);
		expect(await names({ ...BERLIN, radiusKm: 0 })).toEqual(['Close']);
	});

	it('ranks equal scores nearest first, then newest listed first', async () => {
		const hv = new FakeHappyView(ROOT);
		const place = { location: { city: 'Berlin', country: 'DE' } };
		await listDj(hv, 'did:plc:older', 'Older', undefined, place, '2026-01-01T00:00:00.000Z');
		await listDj(hv, 'did:plc:newer', 'Newer', undefined, place, '2026-02-01T00:00:00.000Z');

		const { matches } = await query<Matches>(hv, 'matchPerformers', {});
		expect(matches.map((result) => nameOf(result.performer))).toEqual(['Newer', 'Older']);

		// Metres apart, which leaves their scores alike.
		const town = new FakeHappyView(ROOT);

		for (const [name, metres] of [
			['Near', 0],
			['Far', 30],
			['Mid', 15]
		] as const)
			await listPerformer(town, {
				name,
				location: { city: 'Berlin', country: 'DE', ...BERLIN, latE6: BERLIN.latE6 + metres * 9 }
			});

		const near = await query<Matches>(town, 'matchPerformers', { ...BERLIN, radiusKm: 50 });
		expect(near.matches.map((result) => [nameOf(result.performer), result.score])).toEqual([
			['Near', 100],
			['Mid', 100],
			['Far', 100]
		]);
	});
});

type ShowPage = {
	shows: { uri: string; cid: string; record: { name: string } & JsonObject; performer: Found; distanceM?: number }[];
	cursor?: string;
};

const HOUR = 3_600_000;

/** A time `hours` from now, the way a show carries it. */
const fromNow = (hours: number) => new Date(Date.now() + hours * HOUR).toISOString();

let announced = 0;

/**
 * Delivers a show record like Jetstream would, for `performer` by `did`, with `fields` over valid defaults, each a day
 * later than the last. Returns its URI and CID.
 */
async function publishShow(
	hv: FakeHappyView,
	did: string,
	performer: string,
	fields: JsonObject = {}
): Promise<StrongRef> {
	announced += 1;
	const rkey = `3w${String(announced).padStart(11, '0')}`;

	const value = {
		$type: COLLECTION.show,
		performer,
		event: { uri: `at://${did}/community.lexicon.calendar.event/${rkey}`, cid: 'bafyreievent' },
		name: `Show ${announced}`,
		startsAt: fromNow(24 * announced),
		location: { city: 'Berlin', country: 'DE', ...BERLIN },
		createdAt: '2026-10-01T00:00:00.000Z',
		...fields
	};

	const cid = (await cidForLex(jsonToLex(value))).toString();
	await hv.ingest({ did, collection: COLLECTION.show, rkey, cid, record: value });

	return { uri: `at://${did}/${COLLECTION.show}/${rkey}`, cid };
}

let followed = 0;

/** Delivers a follow record like Jetstream would. Returns its URI. */
async function publishFollow(hv: FakeHappyView, did: string, subject: string, fields: JsonObject = {}) {
	followed += 1;
	const rkey = `3f${String(followed).padStart(11, '0')}`;
	const value = { $type: COLLECTION.follow, subject, createdAt: '2026-10-01T00:00:00.000Z', ...fields };
	await hv.ingest({
		did,
		collection: COLLECTION.follow,
		rkey,
		cid: (await cidForLex(jsonToLex(value))).toString(),
		record: value
	});

	return `at://${did}/${COLLECTION.follow}/${rkey}`;
}

const showNames = (page: ShowPage) => page.shows.map((show) => show.record.name);

describe('show record script', () => {
	it("keeps a DJ's own shows, with only what listings read", async () => {
		// The queries check listings again, so a probe shows what got stored at all.
		const hv = new FakeHappyView(ROOT, { lexicons: [STORED] });
		await listDj(hv, 'did:plc:dj', 'DJ');
		const dj = profileOf('did:plc:dj');
		const crew = await listListing(hv, 'act', 'Crew', { people: ['did:plc:dj'] });
		const startsAt = fromNow(48);

		const kept = await publishShow(hv, 'did:plc:dj', dj, {
			name: 'Tidal Hours',
			startsAt,
			venue: 'Halle Nord',
			location: { city: 'Berlin', country: 'DE', ...BERLIN, street: 'Nordufer 1' },
			status: 'community.lexicon.calendar.event#scheduled',
			tickets: 'https://tickets.example/tidal',
			description: 'Not copied'
		});

		// Only the DJ announces their own shows: nobody's naming an act's listing is kept, the root's included.
		const forCrew = await publishShow(hv, ROOT, crew, { name: 'Crew Night' });
		const faked = await publishShow(hv, 'did:plc:faker', dj);
		const member = await publishShow(hv, 'did:plc:dj', crew);
		const rooted = await publishShow(hv, ROOT, profileOf(ROOT));
		const elsewhere = await publishShow(hv, ROOT, `at://did:plc:stranger/${COLLECTION.listing}/3kcrew`);
		const broken = await publishShow(hv, 'did:plc:dj', dj, { event: 'at://did:plc:dj/x/y' });
		const placeless = await publishShow(hv, 'did:plc:dj', dj, { location: { city: 'Berlin' } });
		const unmapped = await publishShow(hv, 'did:plc:dj', dj, { location: { city: 'Berlin', country: 'DE' } });
		const scripted = await publishShow(hv, 'did:plc:dj', dj, { tickets: 'JavaScript:alert(1)' });

		const { shows } = await query<ShowPage>(hv, 'listShows', { limit: 1 });

		expect(shows).toEqual([
			{
				...kept,
				record: {
					performer: dj,
					event: { uri: expect.stringMatching(/^at:\/\/did:plc:dj\//), cid: 'bafyreievent' },
					name: 'Tidal Hours',
					startsAt,
					venue: 'Halle Nord',
					location: { city: 'Berlin', country: 'DE', ...BERLIN },
					status: 'community.lexicon.calendar.event#scheduled',
					tickets: 'https://tickets.example/tidal',
					createdAt: '2026-10-01T00:00:00.000Z'
				},
				performer: { profile: expect.objectContaining({ uri: dj, listing: expect.any(String) }) }
			}
		]);
		expect(hv.logs).toEqual([
			...[forCrew, faked, member, rooted, elsewhere].map(({ uri }) => `skipped ${uri}: not by its performer`),
			`skipped ${broken.uri}: bad event`,
			`skipped ${placeless.uri}: bad place`,
			`skipped ${unmapped.uri}: bad place`
		]);
		expect(await storedUris(hv, COLLECTION.show)).toEqual([{ uri: kept.uri }, { uri: scripted.uri }]);
		// Only web links stay: listings make the ticket link clickable.
		const [unsafe] = (await query<ShowPage>(hv, 'getShows', { uris: scripted.uri })).shows;
		expect(unsafe.record).not.toHaveProperty('tickets');
	});

	it("keeps only times Postgres reads as instants, since one it can't read would fail every listing", async () => {
		const hv = new FakeHappyView(ROOT);
		await listDj(hv, 'did:plc:dj', 'DJ');
		const dj = profileOf('did:plc:dj');
		const year = new Date().getUTCFullYear() + 1;

		const skipped = [];

		for (const startsAt of [
			`${year}-02-30T20:00:00Z`,
			// A year a hundred divides is a leap year only when four hundred does too.
			'2100-02-29T20:00:00Z',
			'tomorrow',
			`${year}-05-01T20:00:00`,
			`${year}-05-01T24:00:00Z`
		])
			skipped.push(await publishShow(hv, 'did:plc:dj', dj, { startsAt }));

		const kept = await publishShow(hv, 'did:plc:dj', dj, {
			startsAt: `${year}-05-01T20:00:00.5+02:00`,
			endsAt: 'late'
		});

		expect(hv.logs).toEqual(skipped.map(({ uri }) => `skipped ${uri}: bad name or times`));
		const { shows } = await query<ShowPage>(hv, 'listShows');
		expect(shows.map((show) => show.uri)).toEqual([kept.uri]);
		expect(shows[0].record).not.toHaveProperty('endsAt');
	});

	it('removes a deleted show', async () => {
		const hv = new FakeHappyView(ROOT);
		await listDj(hv, 'did:plc:dj', 'DJ');
		const show = await publishShow(hv, 'did:plc:dj', profileOf('did:plc:dj'));

		expect((await query<ShowPage>(hv, 'getShows', { uris: [show.uri] })).shows).toHaveLength(1);
		await remove(hv, show.uri);
		expect((await query<ShowPage>(hv, 'getShows', { uris: [show.uri] })).shows).toEqual([]);
	});
});

describe('calendar event record script', () => {
	const event = (fields: JsonObject = {}) => ({
		name: 'Tidal Hours',
		startsAt: '2026-11-07T23:00:00+01:00',
		createdAt: '2026-10-01T00:00:00.000Z',
		...fields
	});

	it('keeps calendar events as written, by the root and by an account with a Local Network profile', async () => {
		const hv = new FakeHappyView(ROOT);
		const before = await ingest(hv, 'did:plc:dj', CALENDAR_EVENT, 'before', event());
		await ingest(hv, 'did:plc:dj', COLLECTION.profile, 'self', profileRecord('DJ', {}));

		// No show has to name it, so it doesn't matter which of the two HappyView hears of first.
		const kept = await ingest(hv, 'did:plc:dj', CALENDAR_EVENT, 'kept', event({ description: 'Doors at 22:00' }));
		const root = await ingest(hv, ROOT, CALENDAR_EVENT, 'party', event());

		const uris = [
			// From before they had a profile, until a re-read.
			before.uri,
			kept.uri,
			root.uri,
			(await ingest(hv, 'did:plc:nobody', CALENDAR_EVENT, 'theirs', event())).uri
		];

		expect((await query<Records>(hv, 'getRecords', { uris })).records).toEqual([
			{ ...kept, value: { $type: CALENDAR_EVENT, ...event({ description: 'Doors at 22:00' }) } },
			{ ...root, value: { $type: CALENDAR_EVENT, ...event() } }
		]);

		await remove(hv, kept.uri);
		expect((await query<Records>(hv, 'getRecords', { uris })).records).toEqual([
			{ ...root, value: { $type: CALENDAR_EVENT, ...event() } }
		]);
	});
});

describe('RSVP record script and getRsvpStatus', () => {
	it("keeps RSVPs to the root's calendar events, with just the event and the answer", async () => {
		const hv = new FakeHappyView(ROOT);
		const subject = { uri: `at://${ROOT}/${CALENDAR_EVENT}/3mwinter`, cid: 'bafyreicopy' };
		const going = `${CALENDAR_RSVP}#going`;
		const elsewhere = { ...subject, uri: `at://did:plc:dj/${CALENDAR_EVENT}/3mwinter` };

		const kept = await ingest(hv, 'did:plc:fan', CALENDAR_RSVP, 'a', { subject, status: going, note: 'see you' });
		await ingest(hv, 'did:plc:fan', CALENDAR_RSVP, 'b', { subject: elsewhere, status: going });
		await ingest(hv, 'did:plc:fan', CALENDAR_RSVP, 'c', { subject: { uri: subject.uri }, status: going });
		await ingest(hv, 'did:plc:fan', CALENDAR_RSVP, 'd', { subject, status: 7 });
		await ingest(hv, 'did:plc:fan', CALENDAR_RSVP, 'e', { subject: subject.uri, status: going });

		const listed = await query<Records>(hv, 'listRecords', { actor: 'did:plc:fan', collection: CALENDAR_RSVP });
		expect(listed.records).toEqual([{ ...kept, value: { subject, status: going } }]);
		expect(await query(hv, 'getRsvpStatus', { subject: subject.uri, actor: 'did:plc:fan' })).toEqual({
			going: 1,
			interested: 0,
			rsvps: [{ uri: kept.uri, status: going }]
		});
	});
});

describe('follow record script and getFollowStatus', () => {
	it("counts each account following one of the root's projects once, and finds an account's follows", async () => {
		const hv = new FakeHappyView(ROOT);
		const project = await publish(hv);
		const other = await publish(hv);
		const fake = await publish(hv, {}, {}, { did: 'did:plc:stranger' });

		const a = await publishFollow(hv, 'did:plc:a', project);
		const first = await publishFollow(hv, 'did:plc:b', project);
		const second = await publishFollow(hv, 'did:plc:b', project);
		await publishFollow(hv, 'did:plc:c', other);
		await publishFollow(hv, 'did:plc:c', fake);
		await publishFollow(hv, 'did:plc:d', project, { createdAt: 20261001 });

		expect(await query(hv, 'getFollowStatus', { subject: project })).toEqual({ followers: 2, follows: [] });
		expect(await query(hv, 'getFollowStatus', { subject: project, actor: 'did:plc:b' })).toEqual({
			followers: 2,
			follows: [first, second]
		});
		expect(await query(hv, 'getFollowStatus', { subject: project, actor: 'did:plc:c' })).toEqual({
			followers: 2,
			follows: []
		});
		expect(await query(hv, 'getFollowStatus', { subject: fake, actor: 'did:plc:c' })).toEqual({
			followers: 0,
			follows: []
		});

		for (const [did, uri] of [
			['did:plc:a', a],
			['did:plc:b', first]
		])
			await hv.ingest({ did, collection: COLLECTION.follow, rkey: uri.split('/').at(-1)!, cid: '', record: null });
		expect(await query(hv, 'getFollowStatus', { subject: project, actor: 'did:plc:b' })).toEqual({
			followers: 1,
			follows: [second]
		});
	});

	it('counts followers across pages of follows, each account once, with a self-follow left out', async () => {
		const hv = new FakeHappyView(ROOT);
		const project = await publish(hv, {}, { managers: ['did:plc:mara'] });
		await ingest(hv, 'did:plc:mara', COLLECTION.profile, 'self', profileRecord('Mara'));
		const mara = `at://did:plc:mara/${COLLECTION.profile}/self`;
		// 150 accounts, the first 80 with two follows each: 230 follows, three pages of the script's 100.
		const fans = Array.from({ length: 150 }, (_, i) => `did:plc:fan${i}`);

		await hv.seed(
			[...fans, ...fans.slice(0, 80)].map((did, i) => ({
				did,
				collection: COLLECTION.follow,
				rkey: `3f${String(i).padStart(11, '0')}`,
				cid: 'bafyfollow',
				record: { $type: COLLECTION.follow, subject: mara, createdAt: '2026-10-01T00:00:00.000Z' }
			}))
		);
		await publishFollow(hv, 'did:plc:mara', mara);
		const own = await publishFollow(hv, 'did:plc:fan0', mara);

		expect(await query(hv, 'getFollowStatus', { subject: mara, actor: 'did:plc:fan0' })).toEqual({
			followers: 150,
			// In URI order, as the script sorts them.
			follows: [0, 150]
				.map((n) => `at://did:plc:fan0/${COLLECTION.follow}/3f${String(n).padStart(11, '0')}`)
				.concat(own)
				.toSorted()
		});
		expect(await query(hv, 'getFollowStatus', { subject: project })).toEqual({ followers: 0, follows: [] });
	});

	it("keeps follows of profiles it keeps, apart from project follows, and not of your own, and lists the DJ's shows", async () => {
		const hv = new FakeHappyView(ROOT);
		const project = await publish(hv, {}, { managers: ['did:plc:mara'] });
		await listDj(hv, 'did:plc:mara', 'Mara');
		const mara = profileOf('did:plc:mara');
		await publishShow(hv, 'did:plc:mara', mara, { name: 'Tonight' });

		const fan = await publishFollow(hv, 'did:plc:fan', mara);
		await publishFollow(hv, 'did:plc:mara', mara);
		await publishFollow(hv, 'did:plc:fan', `at://did:plc:nobody/${COLLECTION.profile}/self`);
		await publishFollow(hv, 'did:plc:fan', `at://did:plc:mara/${COLLECTION.profile}/other`);

		expect(await query(hv, 'getFollowStatus', { subject: mara, actor: 'did:plc:fan' })).toEqual({
			followers: 1,
			follows: [fan]
		});
		expect(await query(hv, 'getFollowStatus', { subject: project, actor: 'did:plc:fan' })).toEqual({
			followers: 0,
			follows: []
		});

		const kept = async (actor: string) =>
			(await query<Records>(hv, 'listRecords', { actor, collection: COLLECTION.follow })).records.map((row) => row.uri);

		expect(await kept('did:plc:fan')).toEqual([fan]);
		expect(await kept('did:plc:mara')).toEqual([]);

		// Following Mara lists her shows.
		expect(showNames(await query<ShowPage>(hv, 'listShows', { follower: 'did:plc:fan' }))).toEqual(['Tonight']);
	});
});

describe('listShows and getShows', () => {
	it('lists upcoming shows soonest first, only while their performer is listed', async () => {
		const hv = new FakeHappyView(ROOT);
		await listDj(hv, 'did:plc:dj', 'DJ');
		const co = await listDj(hv, 'did:plc:co', 'Co');
		const dj = profileOf('did:plc:dj');
		await ingest(hv, 'did:plc:unlisted', COLLECTION.profile, 'self', profileRecord('Unlisted'));

		const past = await publishShow(hv, 'did:plc:dj', dj, { name: 'Past', startsAt: fromNow(-20) });
		await publishShow(hv, 'did:plc:dj', dj, { name: 'Tonight', startsAt: fromNow(-6) });
		await publishShow(hv, 'did:plc:dj', dj, { name: 'Weekender', startsAt: fromNow(-48), endsAt: fromNow(1) });
		await publishShow(hv, 'did:plc:dj', dj, { name: 'Over', startsAt: fromNow(-48), endsAt: fromNow(-1) });
		await publishShow(hv, 'did:plc:co', profileOf('did:plc:co'), { name: 'Later', startsAt: fromNow(72) });
		// Offsets sort by the instants they mean, not by their text: Sydney's 05:00 is Paris's 20:00 the day before.
		await publishShow(hv, 'did:plc:dj', dj, { name: 'Paris', startsAt: '2099-01-01T00:00:00+01:00' });
		await publishShow(hv, 'did:plc:dj', dj, { name: 'Sydney', startsAt: '2099-01-01T05:00:00+10:00' });
		// A DJ with a profile staff haven't listed.
		await publishShow(hv, 'did:plc:unlisted', profileOf('did:plc:unlisted'), { name: 'Unlisted' });

		const list = async (params: Params = {}) => showNames(await query<ShowPage>(hv, 'listShows', params));

		expect(await list()).toEqual(['Weekender', 'Tonight', 'Later', 'Sydney', 'Paris']);
		expect(await list({ performers: dj })).toEqual(['Weekender', 'Tonight', 'Sydney', 'Paris']);
		expect(await list({ performers: [profileOf('did:plc:co'), profileOf('did:plc:unlisted')] })).toEqual(['Later']);
		expect(await list({ limit: 2 })).toEqual(['Weekender', 'Tonight']);
		expect((await query<ShowPage>(hv, 'listShows', { limit: 2 })).cursor).toBe('2');
		expect((await query<ShowPage>(hv, 'listShows', { limit: 2, cursor: '4' })).cursor).toBeUndefined();
		expect(await list({ limit: 2, cursor: '2' })).toEqual(['Later', 'Sydney']);
		// getShows finds past shows too.
		expect(showNames(await query<ShowPage>(hv, 'getShows', { uris: past.uri }))).toEqual(['Past']);

		// Unlisting a DJ takes their shows off.
		await remove(hv, co);
		expect(await list()).toEqual(['Weekender', 'Tonight', 'Sydney', 'Paris']);
	});

	it("leaves out the shows of accounts the app says aren't active", async () => {
		const hv = new FakeHappyView(ROOT);
		await listDj(hv, 'did:plc:dj', 'DJ');
		await listDj(hv, 'did:plc:co', 'Co');
		await publishShow(hv, 'did:plc:dj', profileOf('did:plc:dj'), { name: 'Tonight', startsAt: fromNow(6) });
		await publishShow(hv, 'did:plc:co', profileOf('did:plc:co'), { name: 'Later', startsAt: fromNow(72) });

		const list = async (params: Params = {}) => showNames(await query<ShowPage>(hv, 'listShows', params));

		expect(await list({ inactive: 'did:plc:co' })).toEqual(['Tonight']);
		expect(await list()).toEqual(['Tonight', 'Later']);
	});

	it('finds shows near a place, and nearest first among the performers someone follows', async () => {
		const hv = new FakeHappyView(ROOT);
		const tide = await listPerformer(hv, { name: 'Tide' });
		const other = await listPerformer(hv, { name: 'Other' });

		const at = (city: string, point: { latE6: number; lngE6: number }) => ({
			location: { city, country: 'DE', ...point }
		});

		await publishShow(hv, didOf(tide), tide, { name: 'Berlin', ...at('Berlin', BERLIN) });
		await publishShow(hv, didOf(tide), tide, { name: 'Hamburg', ...at('Hamburg', HAMBURG) });
		await publishShow(hv, didOf(other), other, { name: 'Potsdam', ...at('Potsdam', POTSDAM) });
		await publishShow(hv, didOf(tide), tide, { name: 'Munich', ...at('Munich', MUNICH) });
		// Inside the box SQL narrows by first, but 56 km from Berlin.
		await publishShow(hv, didOf(other), other, {
			name: 'Corner',
			...at('Corner', { latE6: 52_870_000, lngE6: 14_000_000 })
		});
		await publishFollow(hv, 'did:plc:fan', tide);

		const near = await query<ShowPage>(hv, 'listShows', { ...BERLIN, radiusKm: 50 });
		expect(showNames(near)).toEqual(['Berlin', 'Potsdam']);
		expect(near.shows[1].distanceM).toBeGreaterThan(20_000);
		expect(near.shows[1].distanceM).toBeLessThan(30_000);

		const following = { follower: 'did:plc:fan', ...HAMBURG, sort: 'distance' };
		expect(showNames(await query<ShowPage>(hv, 'listShows', following))).toEqual(['Hamburg', 'Berlin', 'Munich']);
		expect(showNames(await query<ShowPage>(hv, 'listShows', { follower: 'did:plc:fan' }))).toEqual([
			'Berlin',
			'Hamburg',
			'Munich'
		]);
		expect(await query(hv, 'listShows', { follower: 'did:plc:nobody' })).toEqual({ shows: [] });
	});

	it('lists shows at one place soonest first when sorted by distance', async () => {
		const hv = new FakeHappyView(ROOT);
		const tide = await listPerformer(hv, { name: 'Tide' });
		const at = (point: { latE6: number; lngE6: number }) => ({ location: { city: 'Here', country: 'DE', ...point } });
		await publishShow(hv, didOf(tide), tide, { name: 'First', ...at(BERLIN) });
		await publishShow(hv, didOf(tide), tide, { name: 'Near', ...at(POTSDAM) });
		await publishShow(hv, didOf(tide), tide, { name: 'Second', ...at(BERLIN) });

		const page = await query<ShowPage>(hv, 'listShows', { ...POTSDAM, sort: 'distance' });
		expect(showNames(page)).toEqual(['Near', 'First', 'Second']);
	});

	it('finds shows and performers across the antimeridian', async () => {
		const hv = new FakeHappyView(ROOT);
		// Taveuni, Fiji, straddles 180°: Waiyevo is east of it, Vuna west, 20 km apart.
		const waiyevo = { latE6: -16_790_000, lngE6: 179_980_000 };
		const vuna = { latE6: -16_950_000, lngE6: -179_900_000 };
		const location = { city: 'Vuna', country: 'FJ', ...vuna };
		const island = await listPerformer(hv, { name: 'Island Time', location });
		await publishShow(hv, didOf(island), island, { name: 'Beach', location });
		await publishShow(hv, didOf(island), island, { name: 'Harbour', location: { ...location, ...waiyevo } });
		const find = async (params: Params) => performerNames(await query<PerformerPage>(hv, 'searchPerformers', params));

		// From either side of 180°, the box reaches round to the other.
		for (const from of [waiyevo, vuna])
			expect(showNames(await query<ShowPage>(hv, 'listShows', { ...from, radiusKm: 50 }))).toEqual([
				'Beach',
				'Harbour'
			]);
		expect(await find({ ...waiyevo, radiusKm: 50 })).toEqual(['Island Time']);
		expect(await find({ ...vuna, radiusKm: 5 })).toEqual(['Island Time']);
		expect(await find({ latE6: -16_950_000, lngE6: 179_000_000, radiusKm: 50 })).toEqual([]);
	});
});

// Node can't count QuickJS's instructions, so these check that the queries answer over directories this size;
// HappyView's own tests hold the record scripts to the limit.
describe('large directories', () => {
	const tiers = ['community', 'emerging', 'established', 'headliner'];

	const show = { ...BERLIN, budgetTier: 'emerging', capacity: 300, setType: 'peak', formats: 'vinyl' };

	/** One real CID for every seeded record: the queries return it, and nothing here tells records apart by it. */
	const seededCid = async () => (await cidForLex(jsonToLex({ seeded: true }))).toString();

	/**
	 * `count` listed DJs' profiles, DJ stats and listings, as their record scripts keep them, with `levels` fee levels.
	 */
	function listedDjs(count: number, levels = 1) {
		return Array.from({ length: count }, (_unused, i) => {
			const did = `did:plc:dj${i}`;

			const genres = Array.from(
				{ length: 1 + (i % 6) },
				(_, j) => KNOWN_GENRES[(i * 11 + j * 13) % KNOWN_GENRES.length]
			);

			const profile = profileRecord(
				`DJ ${i}`,
				{
					performer: {
						tagline: 'Deep grooves all night long',
						// Every other DJ names no genres, so their DJ stats' are read.
						genres: i % 2 ? genres : [],
						highlights: ['Berghain', 'Tresor', 'Panorama Bar'],
						formats: i % 2 ? ['vinyl'] : ['cdj', 'vinyl'],
						setTypes: ['peak', 'closing'],
						fees: Array.from({ length: levels }, (_, j) => ({ label: `Level ${j}`, tier: tiers[(i + j) % 4] })),
						travel: { radiusKm: i % 500 },
						capacity: { min: 100, max: 800 + i },
						lookingFor: 'Warehouse parties and small clubs. '.repeat(5)
					}
				},
				{
					bio: 'A DJ who plays warehouse parties and small clubs. '.repeat(5),
					location: {
						city: `City ${i % 50}`,
						country: 'DE',
						latE6: 47_000_000 + ((i * 6007) % 8_000_000),
						lngE6: 6_000_000 + ((i * 99_991) % 9_000_000)
					}
				}
			);

			const stats = {
				generatedAt: '2026-10-01T00:00:00.000Z',
				tempo: { low: 120, high: 132, median: 126 },
				genres: genres.map((name, j) => ({ name, share: 40 - j * 5 }))
			};

			const listedAt = new Date(Date.UTC(2026, 1, 1) + i * 60_000).toISOString();

			return [
				{ did, collection: COLLECTION.profile, rkey: 'self', record: profile },
				{ did, collection: COLLECTION.djProfile, rkey: 'self', record: stats },
				{ did: ROOT, collection: COLLECTION.listingProfile, rkey: did, record: { subject: did, createdAt: listedAt } }
			];
		}).flat();
	}

	/** A directory of 1,000 listed DJs with `levels` fee levels each. */
	async function directory(levels: number): Promise<FakeHappyView> {
		const hv = new FakeHappyView(ROOT);
		const cid = await seededCid();

		// Stored without running the record scripts 3,000 times: they keep valid records as they are, and only the
		// queries over them are measured.
		await hv.seed(listedDjs(1000, levels).map((record) => ({ ...record, cid })));

		return hv;
	}

	/** Runs each of `queries`, each of which has to answer with a view its lexicon allows. */
	async function answers(hv: FakeHappyView, queries: [keyof typeof DIRECTORY, Params][]) {
		for (const [name, params] of queries) await query(hv, name, params);
	}

	it('searches and matches 1,000 listed DJs', { tags: ['large'] }, async () => {
		const queries: [keyof typeof DIRECTORY, Params][] = [
			['searchPerformers', {}],
			['searchPerformers', { sort: 'name' }],
			['searchPerformers', { q: 'deep grooves' }],
			['searchPerformers', { ...BERLIN, radiusKm: 2000, genres: ['techno', 'house'] }],
			['searchPerformers', { ...BERLIN, radiusKm: 2000, sort: 'distance' }],
			['searchPerformers', { feeTiers: ['emerging', 'established'] }],
			['matchPerformers', { ...show, genres: ['techno', 'house', 'disco'], includeOutOfRange: true }],
			['matchPerformers', { ...show, genres: KNOWN_GENRES.slice(0, 12), includeOutOfRange: true }],
			['getStats', {}]
		];

		await expect(answers(await directory(1), queries)).resolves.toBeUndefined();
	});

	it('filters and matches 1,000 listed DJs with 10 fee levels each', { tags: ['large'] }, async () => {
		const queries: [keyof typeof DIRECTORY, Params][] = [
			['searchPerformers', { feeTiers: ['headliner'] }],
			['matchPerformers', { ...show, genres: ['techno', 'house', 'disco'], includeOutOfRange: true }]
		];

		await expect(answers(await directory(10), queries)).resolves.toBeUndefined();
	});

	it('lists from 1,000 upcoming shows', { tags: ['large'] }, async () => {
		const hv = new FakeHappyView(ROOT);
		const cid = await seededCid();

		const shows = Array.from({ length: 1000 }, (_unused, i) => {
			const did = `did:plc:dj${i % 50}`;

			return {
				did,
				collection: COLLECTION.show,
				rkey: `3w${String(i).padStart(11, '0')}`,
				record: {
					performer: profileOf(did),
					event: { uri: `at://${did}/community.lexicon.calendar.event/${i}`, cid: 'bafyreievent' },
					name: `Show ${i}`,
					startsAt: fromNow(1 + i),
					location: {
						city: `City ${i % 50}`,
						country: 'DE',
						latE6: 47_000_000 + ((i * 7919) % 8_000_000),
						lngE6: 6_000_000 + ((i * 104_729) % 9_000_000)
					},
					createdAt: '2026-10-01T00:00:00.000Z'
				}
			};
		});

		const follows = Array.from({ length: 25 }, (_unused, i) => ({
			did: 'did:plc:fan',
			collection: COLLECTION.follow,
			rkey: `3f${String(i).padStart(11, '0')}`,
			record: { subject: profileOf(`did:plc:dj${i}`), createdAt: '2026-10-01T00:00:00.000Z' }
		}));

		await hv.seed([...listedDjs(50), ...shows, ...follows].map((record) => ({ ...record, cid })));

		const queries: Params[] = [
			{ limit: 100 },
			{ ...BERLIN, radiusKm: 2000, limit: 100 },
			{ ...BERLIN, radiusKm: 2000, limit: 100, cursor: '900' },
			{ follower: 'did:plc:fan', ...BERLIN, sort: 'distance', limit: 100 }
		];

		for (const params of queries)
			expect((await query<ShowPage>(hv, 'listShows', params)).shows.length).toBeGreaterThan(0);
	});

	it('keeps a 500-track set and counts supports over 2,000 sets and 500-track ones', { tags: ['large'] }, async () => {
		const hv = new FakeHappyView(ROOT);
		const djs = Array.from({ length: 50 }, (_, i) => `did:plc:dj${i}`);

		await publishSet(hv, djs[0], {
			tracks: Array.from({ length: 500 }, (_, i) => ({
				trackName: `Track ${i}`,
				artist: `Artist ${i} & Guest`,
				artists: [{ artistName: `Artist ${i}`, artistMbId: mbid(i) }, { artistName: 'Guest' }],
				recordingMbId: mbid(i),
				isrc: `DEAA126${String(i).padStart(5, '0')}`,
				startSeconds: i * 300
			}))
		});
		expect(hv.failures).toEqual([]);

		// Stored as the record script leaves them, without running it 2,000 times (each tracklist as its named tracks):
		// 50 listed DJs with 40 sets of 25 tracks, from 3,000 tracks by 600 artists, some played far more than others,
		// a third of them without IDs. One of them also has 20 sets of 500 tracks, all crediting one artist.
		let seed = 1;

		const random = () => {
			seed = (seed * 48_271) % 2_147_483_647;

			return seed / 2_147_483_647;
		};

		const stored = (n: number) => {
			const artist = `Artist ${n % 600}`;
			const ids = n % 3 ? { recordingMbId: mbid(n), isrc: `DEAA126${String(n).padStart(5, '0')}` } : {};

			const artists = [
				{ artistName: artist, key: artist.toLowerCase(), ...(n % 3 && { artistMbId: mbid(100_000 + (n % 600)) }) }
			];

			return { title: `Track ${n}`, artist, artists, ...ids, key: `${artist.toLowerCase()}\ntrack ${n}` };
		};

		const cid = await seededCid();
		const cities = ['Berlin', 'Hamburg', 'Leipzig', 'Cologne', 'Munich'];

		await hv.seed(listedDjs(50).map((record) => ({ ...record, cid })));

		const marathon = Array.from({ length: 500 }, (_track, t) => ({
			title: `Long ${t}`,
			artist: 'Marathon',
			artists: [{ artistName: 'Marathon', key: 'marathon' }],
			key: `marathon\nlong ${t}`,
			startSeconds: t * 60
		}));

		const long = Array.from({ length: 20 }, (_set, s) => ({
			did: djs[1],
			collection: COLLECTION.djSet,
			rkey: `3u${String(s).padStart(11, '0')}`,
			cid,
			record: {
				date: `2026-08-${String(s + 1).padStart(2, '0')}`,
				kind: 'mix',
				trackCount: 500,
				tracks: marathon,
				namedTracks: marathon
			}
		}));

		await hv.seed(long);

		const sets = djs.flatMap((did, d) =>
			Array.from({ length: 40 }, (_set, s) => {
				const tracks = Array.from({ length: 25 }, (_track, t) => ({
					...stored(Math.floor(3000 * random() ** 3)),
					startSeconds: t * 240
				}));

				return {
					did,
					collection: COLLECTION.djSet,
					rkey: `3t${String(d * 40 + s).padStart(11, '0')}`,
					cid,
					record: {
						date: new Date(Date.UTC(2026, 0, 1 + ((d * 7 + s * 11) % 280))).toISOString().slice(0, 10),
						kind: 'club',
						location: { country: 'DE', locality: cities[(d + s) % cities.length] },
						trackCount: tracks.length,
						tracks,
						namedTracks: tracks
					}
				};
			})
		);

		await hv.seed(sets);

		const queries: [keyof typeof DIRECTORY, Params][] = [
			['getCharts', {}],
			['getCharts', { since: '2026-09-01', before: '2026-10-01', city: 'Berlin', country: 'DE', limit: 100 }],
			['getArtist', { name: 'Artist 0' }],
			['getArtist', { mbid: mbid(100_001) }],
			['getArtist', { name: 'Marathon' }],
			['listSets', { actors: djs[1], limit: 100 }],
			['listRecords', { actor: djs[1], collection: COLLECTION.djSet, limit: 100 }],
			['searchArtists', { q: 'artist 1', limit: 50 }],
			['searchArtists', {}]
		];

		await expect(answers(hv, queries)).resolves.toBeUndefined();
	});
});
