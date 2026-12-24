import { cidForLex } from '@atproto/lex-cbor';
import { type JsonObject, jsonToLex } from '@atproto/lex-json';
import { CALENDAR_EVENT, COLLECTION, DIRECTORY } from '#lib/nsid.ts';
import { ADDRESS } from '#lib/places.ts';
import { FAMILY_OF } from '#lib/taxonomy/genres.ts';
import { cityKey } from '../services/city-points';
import type { SeededRecord } from './happyview';

const KNOWN_GENRES = [...FAMILY_OF.keys()].sort();

export const BERLIN = { latE6: 52_520_000, lngE6: 13_405_000 };

export type Place = { latE6: number; lngE6: number };

/** A directory query's params, as an XRPC client sends them. */
export type Params = Record<string, string | number | boolean | string[]>;

/** A directory query, by its name in DIRECTORY, with its params. */
export type DirectoryQuery = [keyof typeof DIRECTORY, Params];

/** Records as their record scripts keep them, and the queries to run over them. */
export type LargeDirectory = { records: SeededRecord[]; queries: DirectoryQuery[] };

/** Where an XRPC client calls directory query `name` with `params` on the HappyView at `base`. */
export function queryUrl(base: string, name: keyof typeof DIRECTORY, params: Params = {}): string {
	const search = Object.entries(params)
		.flatMap(([key, value]) => [value].flat().map((item) => `${key}=${encodeURIComponent(item)}`))
		.join('&');

	return `${base}/xrpc/${DIRECTORY[name]}?${search}`;
}

/** A DJ's performer URI: their profile. */
export const profileOf = (did: string) => `at://${did}/${COLLECTION.profile}/self`;

/** A calendar event's location at `place`, in the decimal degrees community.lexicon.location.geo holds. */
export const geo = ({ latE6, lngE6 }: Place) => ({
	$type: 'community.lexicon.location.geo',
	latitude: String(latE6 / 1e6),
	longitude: String(lngE6 / 1e6)
});

const HOUR = 3_600_000;

/** A time `hours` from now, the way a show carries it. */
export const fromNow = (hours: number) => new Date(Date.now() + hours * HOUR).toISOString();

/** A MusicBrainz ID that's easy to tell apart in a test. */
export const mbid = (n: number) => `bead0000-cafe-4000-8000-${String(n).padStart(12, '0')}`;

/** A valid profile record named `name`, in Berlin, with `sections` (the performer section on by default). */
export function profileRecord(
	name: string,
	sections: JsonObject = { performer: {} },
	basics: JsonObject = {}
): JsonObject {
	return {
		basics: { name, location: { $type: ADDRESS, locality: 'Berlin', country: 'DE' }, ...basics },
		...sections,
		createdAt: '2026-01-01T00:00:00.000Z',
		updatedAt: '2026-01-01T00:00:00.000Z'
	};
}

const TIERS = ['community', 'emerging', 'established', 'headliner'];

/** A show to match DJs for. */
const SHOW = { ...BERLIN, budgetTier: 'emerging', capacity: 300, setType: 'peak', formats: 'vinyl' };

/** How many cities listedDjs' DJs are spread over. */
const CITIES = 50;

/** `root`'s point for each city listedDjs' DJs are in, as the city search writes them, so distances are measured. */
const cityPoints = (root: string) =>
	Array.from({ length: CITIES }, (_unused, c) => {
		const address = { locality: `City ${c}`, country: 'DE' };
		const latitude = String((47_000_000 + ((c * 6007) % 8_000_000)) / 1e6);
		const longitude = String((6_000_000 + ((c * 99_991) % 9_000_000)) / 1e6);

		return {
			did: root,
			collection: COLLECTION.city,
			rkey: cityKey(address),
			record: { address, geo: { latitude, longitude }, source: 'geonames', createdAt: '2026-01-01T00:00:00.000Z' }
		};
	});

/**
 * `count` DJs' profiles and DJ stats, `root`'s listings of them and its points for their cities, as their record
 * scripts keep them, with `levels` fee levels each. Without a CID: each directory adds its own.
 */
function listedDjs(root: string, count: number, levels = 1) {
	const djs = Array.from({ length: count }, (_unused, i) => {
		const did = `did:plc:dj${i}`;

		const genres = Array.from({ length: 1 + (i % 6) }, (_, j) => KNOWN_GENRES[(i * 11 + j * 13) % KNOWN_GENRES.length]);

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
					fees: Array.from({ length: levels }, (_, j) => ({ label: `Level ${j}`, tier: TIERS[(i + j) % 4] })),
					travel: { radiusKm: i % 500 },
					capacity: { min: 100, max: 800 + i },
					lookingFor: 'Warehouse parties and small clubs. '.repeat(5)
				}
			},
			{
				bio: 'A DJ who plays warehouse parties and small clubs. '.repeat(5),
				location: { $type: ADDRESS, locality: `City ${i % CITIES}`, country: 'DE' }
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
			{ did: root, collection: COLLECTION.listingProfile, rkey: did, record: { subject: did, createdAt: listedAt } }
		];
	});

	return [...djs.flat(), ...cityPoints(root)];
}

/** 1,000 shows by 50 listed DJs, starting an hour apart from an hour from now, and a fan's follows of 25 of the DJs. */
function upcomingShows(root: string) {
	const shows = Array.from({ length: 1000 }, (_unused, i) => {
		const did = `did:plc:dj${i % 50}`;
		const rkey = `3w${String(i).padStart(11, '0')}`;
		const place = { latE6: 47_000_000 + ((i * 7919) % 8_000_000), lngE6: 6_000_000 + ((i * 104_729) % 9_000_000) };
		const createdAt = '2026-10-01T00:00:00.000Z';
		const event = { uri: `at://${did}/${CALENDAR_EVENT}/${rkey}`, cid: 'bafyreievent' };

		return [
			{
				did,
				collection: CALENDAR_EVENT,
				rkey,
				record: { name: `Show ${i}`, startsAt: fromNow(1 + i), locations: [geo(place)], createdAt }
			},
			{ did, collection: COLLECTION.show, rkey, record: { performer: profileOf(did), event, createdAt } }
		];
	}).flat();

	const follows = Array.from({ length: 25 }, (_unused, i) => ({
		did: 'did:plc:fan',
		collection: COLLECTION.follow,
		rkey: `3f${String(i).padStart(11, '0')}`,
		record: { subject: profileOf(`did:plc:dj${i}`), createdAt: '2026-10-01T00:00:00.000Z' }
	}));

	return [...listedDjs(root, 50), ...shows, ...follows];
}

/**
 * 50 listed DJs with 40 sets of 25 tracks each, as the set record script leaves them (each tracklist as its named
 * tracks), from 3,000 tracks by 600 artists, some played far more than others, a third of them without IDs. The second
 * DJ also has 20 sets of 500 tracks, all crediting one artist.
 */
function playedSets(root: string) {
	const djs = Array.from({ length: 50 }, (_, i) => `did:plc:dj${i}`);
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

	const cities = ['Berlin', 'Hamburg', 'Leipzig', 'Cologne', 'Munich'];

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
		record: {
			date: `2026-08-${String(s + 1).padStart(2, '0')}`,
			kind: 'mix',
			trackCount: 500,
			tracks: marathon,
			namedTracks: marathon
		}
	}));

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

	return [...listedDjs(root, 50), ...long, ...sets];
}

/** The URI of a seeded record. */
const uriOf = ({ did, collection, rkey }: Omit<SeededRecord, 'cid' | 'record'>) => `at://${did}/${collection}/${rkey}`;

/**
 * The largest directories the directory's queries read, as their record scripts keep them, each with the queries to
 * run over it: they hold HappyView's instruction limit to these. `root` lists the DJs.
 */
export async function largeDirectories(root: string) {
	// One real CID for every record: the queries return it, and nothing here tells records apart by it.
	const cid = (await cidForLex(jsonToLex({ seeded: true }))).toString();
	const withCid = (records: Omit<SeededRecord, 'cid'>[]) => records.map((record) => ({ ...record, cid }));
	const genres = ['techno', 'house', 'disco'];
	const shows = withCid(upcomingShows(root));
	const sets = withCid(playedSets(root));
	const longSets = sets.filter(({ rkey }) => rkey.startsWith('3u'));

	const djs: LargeDirectory = {
		records: withCid(listedDjs(root, 1000)),
		queries: [
			['searchPerformers', {}],
			['searchPerformers', { sort: 'name' }],
			['searchPerformers', { q: 'deep grooves' }],
			['searchPerformers', { ...BERLIN, radiusKm: 2000, genres: ['techno', 'house'] }],
			['searchPerformers', { ...BERLIN, radiusKm: 2000, sort: 'distance' }],
			['searchPerformers', { feeTiers: ['emerging', 'established'] }],
			['matchPerformers', { ...SHOW, genres, includeOutOfRange: true }],
			['matchPerformers', { ...SHOW, genres: KNOWN_GENRES.slice(0, 12), includeOutOfRange: true }],
			['getStats', {}]
		]
	};

	const djsWithFeeLevels: LargeDirectory = {
		records: withCid(listedDjs(root, 1000, 10)),
		queries: [
			['searchPerformers', { feeTiers: ['headliner'] }],
			['matchPerformers', { ...SHOW, genres, includeOutOfRange: true }]
		]
	};

	const upcoming: LargeDirectory = {
		records: shows,
		queries: [
			['listShows', { limit: 100 }],
			['listShows', { ...BERLIN, radiusKm: 2000, limit: 100 }],
			['listShows', { ...BERLIN, radiusKm: 2000, limit: 100, cursor: '900' }],
			['listShows', { follower: 'did:plc:fan', ...BERLIN, sort: 'distance', limit: 100 }],
			[
				'getShows',
				{
					uris: shows
						.filter(({ collection }) => collection === COLLECTION.show)
						.slice(0, 25)
						.map(uriOf)
				}
			]
		]
	};

	const djSets: LargeDirectory = {
		records: sets,
		queries: [
			['getCharts', {}],
			['getCharts', { since: '2026-09-01', before: '2026-10-01', city: 'Berlin', country: 'DE', limit: 100 }],
			['getArtist', { name: 'Artist 0' }],
			['getArtist', { mbid: mbid(100_001) }],
			['getArtist', { name: 'Marathon' }],
			['getSets', { uris: longSets.concat(sets.slice(-5)).map(uriOf) }],
			['listSets', { actors: 'did:plc:dj1', limit: 100 }],
			['listRecords', { actor: 'did:plc:dj1', collection: COLLECTION.djSet, limit: 100 }],
			['searchArtists', { q: 'artist 1', limit: 50 }],
			['searchArtists', {}]
		]
	};

	return { djs, djsWithFeeLevels, upcoming, djSets };
}
