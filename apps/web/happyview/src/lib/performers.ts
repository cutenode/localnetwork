// The performers the directory lists, as searchPerformers, matchPerformers, getStats and the shows read them: DJs whose
// profile has the performer section on and that the root lists (a computer.localnetwork.listing.profile keyed by their
// DID).
import type { performerView } from 'happyview:lexicons/computer.localnetwork.directory.defs';
import type { Record as ProfileRecord } from 'happyview:lexicons/computer.localnetwork.profile';
import type {
	basics as Basics,
	performer as PerformerSection
} from 'happyview:lexicons/computer.localnetwork.section.defs';
import { DJ_LISTING, DJ_PROFILE, list, marks, PROFILE, query, type SqlValue } from './directory';
import { degreeE6 } from './geo';
import { ADDRESS, address } from './places';
import { isObject, isString } from './records';
import type { Performer } from './search';

/** A listed performer: its view (without a distance), and what searching, matching and counting read of it. */
export type Listed = {
	view: performerView;
	uri: string;
	/** What a search finds it by as its name: its alias, when it has one, and its own name. */
	name: string;
	basics: Basics;
	section: PerformerSection;
	/** Its performer section's genres, or for a DJ whose section names none, the ones they play most. */
	genres: string[];
	/** Where its city is, for distances (performerPlace), when the root has a point for it. */
	point?: { latE6: number; lngE6: number };
};

/** How a list is ordered: by name, or newest listed first. */
export type Order = 'name' | 'recent';

/** The root's point for a city (computer.localnetwork.city), which performers.ts joins to a profile's city. */
const CITY = 'computer.localnetwork.city';

/** The text at `path` in the record aliased `alias`, empty when missing, ASCII letters uppercased as CityPoints keys it. */
const placeText = (alias: string, path: string) =>
	`upper(coalesce(${alias}.record::jsonb #>> '{${path}}', '') COLLATE "C")`;

/**
 * The root's point (aliased c) for the city of the profile p, when its location is an address: the same city (locality),
 * region and country, ASCII case aside, as CityPoints keys it. So a profile with no region only gets a point with none,
 * even when one region has a city of that name: one rule wherever a point is looked up, and a city picked from the
 * search always carries its region. With two such points there's no knowing which, so it has none. Its placeholders are the root's DID and the city collection.
 */
const CITY_POINT =
	` LEFT JOIN LATERAL (SELECT CASE WHEN count(*) = 1 THEN min(c.record) END AS record` +
	` FROM happyview_records AS c WHERE c.did = ? AND c.collection = ?` +
	` AND p.record::jsonb #>> '{basics,location,$type}' = '${ADDRESS}'` +
	` AND ${placeText('c', 'address,locality')} = ${placeText('p', 'basics,location,locality')}` +
	` AND ${placeText('c', 'address,country')} = ${placeText('p', 'basics,location,country')}` +
	` AND ${placeText('c', 'address,region')} = ${placeText('p', 'basics,location,region')}) AS c ON true`;

/**
 * SQL for a listed performer's place as E6 integers, NULL when it has none: the root's point for its city. A function,
 * since a script's top level can't call what it imports.
 */
export function performerPlace() {
	return { latE6: degreeE6('c.record', 'geo,latitude'), lngE6: degreeE6('c.record', 'geo,longitude') };
}

/**
 * Listed DJs' profiles (aliased p) with the root's listing of each (l, keyed by the DJ's DID), their DJ stats (d) and
 * their city's point (c), up to the IN list of the DJs' DIDs. Its placeholders are the root's DID and the listing and DJ
 * stats collections, the root's DID and the city collection, and the profile collection. `played` is the DJ stats'
 * genres as JSON.
 */
const profiles = (place = performerPlace()) =>
	`SELECT p.uri, p.cid, p.record, l.uri AS listing,` +
	` CASE WHEN left((d.record::jsonb -> 'genres')::text, 1) = '[' THEN d.record::jsonb ->> 'genres' END AS played,` +
	` ${place.latE6} AS "latE6", ${place.lngE6} AS "lngE6"` +
	` FROM happyview_records AS p` +
	` JOIN happyview_records AS l ON l.did = ? AND l.collection = ? AND l.rkey = p.did` +
	` LEFT JOIN happyview_records AS d ON d.did = p.did AND d.collection = ? AND d.rkey = 'self'` +
	CITY_POINT +
	` WHERE p.collection = ? AND p.rkey = 'self' AND p.did IN (`;

// A DJ's alias, which the profile record script keeps only as a string, names them in place of their own name.
const DJ_NAME = `coalesce(p.record::jsonb ->> 'alias', p.record::jsonb #>> '{basics,name}')`;

const DJ_ORDER: Record<Order, string> = {
	name: ` ORDER BY lower(${DJ_NAME} COLLATE pg_c_utf8), ${DJ_NAME} COLLATE "C", p.uri COLLATE "C"`,
	recent: ` ORDER BY (l.record::jsonb ->> 'createdAt') COLLATE "C" DESC, p.uri COLLATE "C"`
};

/**
 * The genres a DJ's profile is searched by: its performer section's, else up to 12 the DJ plays most (`played`, the
 * shares in their DJ stats as JSON, which their record script keeps as written).
 */
function profileGenres(performer: PerformerSection, played: string | null): string[] {
	if (list(performer.genres).length > 0) return [...list(performer.genres)];

	// The SQL reads `played` only when it's a list.
	const shares: Json[] = played ? JSON.parse(played) : [];

	return shares.flatMap((share) => (isObject(share) && isString(share.name) ? [share.name] : [])).slice(0, 12);
}

/**
 * The listed DJs among `djs` (DIDs from listedDjs), narrowed by `where` (SQL starting with ' AND ' over the profile
 * aliased p and its DJ stats aliased d, its placeholders filled from `args`) and in `order`.
 */
export async function listedProfiles(
	root: string,
	djs: readonly string[],
	where = '',
	args: readonly SqlValue[] = [],
	order: Order = 'recent'
): Promise<Listed[]> {
	if (djs.length === 0) return [];

	const rows = await query<{
		uri: string;
		cid: string;
		record: string;
		listing: string;
		played: string | null;
		latE6: number | null;
		lngE6: number | null;
	}>(`${profiles()}${marks(djs.length)})${where}${DJ_ORDER[order]}`, [
		root,
		DJ_LISTING,
		DJ_PROFILE,
		root,
		CITY,
		PROFILE,
		...djs,
		...args
	]);

	return rows.map((row) => {
		const record: ProfileRecord = JSON.parse(row.record);
		// listedDjs reads only profiles whose performer section is an object.
		const section = record.performer!;
		const genres = profileGenres(section, row.played);

		return {
			view: { profile: { uri: row.uri, cid: row.cid, record, listing: row.listing, genres } },
			uri: row.uri,
			name: record.alias ? `${record.alias} ${record.basics.name}` : record.basics.name,
			basics: record.basics,
			section,
			genres,
			...(row.latE6 !== null && row.lngE6 !== null && { point: { latE6: Number(row.latE6), lngE6: Number(row.lngE6) } })
		};
	});
}

/** What a search reads of a listed performer. */
export function searched(found: Listed): Performer {
	const { section, basics } = found;

	return {
		name: found.name,
		tagline: section.tagline,
		bio: basics.bio,
		lookingFor: section.lookingFor,
		highlights: section.highlights,
		genres: found.genres,
		formats: section.formats,
		setTypes: section.setTypes,
		// SAFETY: a record is JSON.
		location: address(basics.location as Json | undefined)
	};
}

/** `found`'s view, `distanceM` from the searched place when there was one. */
export function withDistance(found: Listed, distanceM: number | undefined): performerView {
	return { profile: { ...found.view.profile, distanceM } };
}
