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
import { isObject, isString } from './records';
import type { Performer } from './search';

/** A listed performer: its view (without a distance), and what searching, matching and counting read of it. */
export type Listed = {
	view: performerView;
	uri: string;
	name: string;
	basics: Basics;
	section: PerformerSection;
	/** Its performer section's genres, or for a DJ whose section names none, the ones they play most. */
	genres: string[];
};

/** How a list is ordered: by name, or newest listed first. */
export type Order = 'name' | 'recent';

/**
 * Listed DJs' profiles (aliased p) with the root's listing of each (l, keyed by the DJ's DID) and their DJ stats (d), up
 * to the IN list of the DJs' DIDs. Its placeholders are the root's DID and the listing, DJ stats and profile
 * collections. `played` is the DJ stats' genres as JSON.
 */
const PROFILES =
	`SELECT p.uri, p.cid, p.record, l.uri AS listing,` +
	` CASE WHEN left((d.record::jsonb -> 'genres')::text, 1) = '[' THEN d.record::jsonb ->> 'genres' END AS played` +
	` FROM happyview_records AS p` +
	` JOIN happyview_records AS l ON l.did = ? AND l.collection = ? AND l.rkey = p.did` +
	` LEFT JOIN happyview_records AS d ON d.did = p.did AND d.collection = ? AND d.rkey = 'self'` +
	` WHERE p.collection = ? AND p.rkey = 'self' AND p.did IN (`;

const DJ_NAME = `(p.record::jsonb #>> '{basics,name}')`;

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
	}>(`${PROFILES}${marks(djs.length)})${where}${DJ_ORDER[order]}`, [
		root,
		DJ_LISTING,
		DJ_PROFILE,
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
			name: record.basics.name,
			basics: record.basics,
			section,
			genres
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
		location: basics.location
	};
}

/** `found`'s view, `distanceM` from the searched place when there was one. */
export function withDistance(found: Listed, distanceM: number | undefined): performerView {
	return { profile: { ...found.view.profile, distanceM } };
}
