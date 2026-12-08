// searchProjects and searchPerformers filter and rank a performer, a project's profile or a DJ's, by what both have:
// name, tagline, bio, lookingFor, highlights, genres, formats, setTypes, and location (which a DJ can leave out).
import { asciiLower } from './checks';
import { type Condition, list, marks, offset, pageSize, text } from './directory';
import { normalizeGenres, similarities } from './genres';
import type { Point } from './geo';

/** What a search reads of a performer. */
export type Performer = {
	name: string;
	tagline?: string;
	bio?: string;
	lookingFor?: string;
	highlights?: string[];
	genres: string[];
	formats?: string[];
	setTypes?: string[];
	location?: { city?: string; region?: string; country?: string; latE6?: number; lngE6?: number };
};

/** What a search takes from its params to filter, sort and page by. */
type SearchParams = {
	genres?: string[];
	formats?: string[];
	setTypes?: string[];
	sort?: string;
	limit?: number;
	cursor?: string;
};

/** A page of results, how many there are across every page, and the cursor for the next page when there is one. */
type SearchResults<View> = { page: View[]; total: number; cursor?: string };

/** A result before it's paged: its view, how far and how relevant it was, and `i`, its place in SQL's order. */
export type Item<View> = { view: View; km?: number; rank: number; i: number };

/** UTF-8's multibyte characters count as word characters, so accented words stay whole. */
const WORD = /[0-9a-z\u0080-\u{10FFFF}]+/gu;

const NOT_WORD = /[^0-9a-z\u0080-\u{10FFFF}]+/gu;

/** Up to 8 lowercase words from `q`. */
export function terms(q: string): string[] {
	return (asciiLower(q).match(WORD) ?? []).slice(0, 8);
}

/** `value` as lowercase words, each after a space, so ' ' + term finds a word starting with term. */
const words = (value: string) => ` ${asciiLower(value).replace(NOT_WORD, ' ')}`;

/**
 * How well a performer matches `needles` (' ' + term each), weighting the fields it's found in (name 10, tagline 4,
 * about 1, genres 6, place 3) for every term found. Undefined when some term matches nowhere.
 */
export function relevance(performer: Performer, needles: readonly string[]): number | undefined {
	const location = performer.location ?? {};
	const name = words(performer.name);
	const tagline = words(performer.tagline ?? '');
	const about = words(`${performer.bio ?? ''} ${performer.lookingFor ?? ''} ${list(performer.highlights).join(' ')}`);
	const genres = words(list(performer.genres).join(' '));
	const place = words(`${location.city ?? ''} ${location.region ?? ''} ${location.country ?? ''}`);
	let total = 0;

	for (const needle of needles) {
		const found =
			(name.includes(needle) ? 10 : 0) +
			(tagline.includes(needle) ? 4 : 0) +
			(about.includes(needle) ? 1 : 0) +
			(genres.includes(needle) ? 6 : 0) +
			(place.includes(needle) ? 3 : 0);

		if (found === 0) return undefined;
		total += found;
	}

	return total;
}

/** True when nothing is wanted or `offered` (a list, maybe missing) shares a value with `wanted`. */
const overlaps = (wanted: readonly string[], offered: readonly string[] | undefined) =>
	wanted.length === 0 || list(offered).some((value) => wanted.includes(value));

/**
 * An SQL condition keeping records with a fee level (the objects at `fees`, a Postgres path into `column`, like
 * 'profile,fees') in one of `tiers`, or whose one fee from before fee levels (at `legacy`, when given) is, and its
 * placeholders' values. Fees that aren't a list count as none, rather than failing the query.
 */
export function inFeeTiers(column: string, fees: string, tiers: readonly string[], legacy?: string): Condition {
	const inTiers = ` IN (${marks(tiers.length)})`;
	const feeList = `${column}::jsonb #> '{${fees}}'`;

	const clause =
		`EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN left((${feeList})::text, 1) = '[' THEN ${feeList}` +
		` ELSE '[]' END) AS fee WHERE fee ->> 'tier'${inTiers})`;

	if (!legacy) return { clause, values: [...tiers] };

	return {
		clause: `(${clause} OR ${column}::jsonb #>> '{${legacy},tier}'${inTiers})`,
		values: [...tiers, ...tiers]
	};
}

/**
 * The filters SQL can't apply, short of distance and search words, from the genres, formats and setTypes params: a
 * function saying whether a performer plays one of those genres or a close subgenre, and has one of those formats and
 * set types, each only when the params ask for any.
 */
export function performerFilter(params: SearchParams): (performer: Performer) => boolean {
	const close = new Set<string>();

	for (const want of normalizeGenres(params.genres ?? [], 20))
		for (const [genre, value] of similarities(want)) if (value >= 0.6) close.add(genre);

	const formats = params.formats ?? [];
	const setTypes = params.setTypes ?? [];

	return (performer) => {
		if (!(overlaps(formats, performer.formats) && overlaps(setTypes, performer.setTypes))) return false;

		if (close.size === 0) return true;

		return normalizeGenres(performer.genres, 12).some((genre) => close.has(genre));
	};
}

/** How a search sorts: as the sort param says, else by relevance with search words, by distance from a place, or newest first. */
export function searchSort(params: SearchParams, needles: readonly string[], near: Point | undefined): string {
	return text(params.sort) ?? (needles.length > 0 ? 'relevance' : near ? 'distance' : 'recent');
}

/**
 * Sorts search results (in order by name or newest first, which `i` numbers) by relevance (when there were search
 * words) or distance when `sort` asks, ties keeping that order, and returns a page of their views, the total, and the
 * next cursor.
 */
export function searchPage<View>(
	items: Item<View>[],
	sort: string,
	params: SearchParams,
	needles: readonly string[]
): SearchResults<View> {
	let sorted = items;

	if (sort === 'relevance' && needles.length > 0) {
		// Relevance is a small whole number, so grouping by it sorts in one pass, each group in order.
		const groups = new Map<number, Item<View>[]>();

		for (const item of items) {
			const group = groups.get(item.rank);

			if (group) group.push(item);
			else groups.set(item.rank, [item]);
		}

		sorted = [...groups.keys()].sort((a, b) => b - a).flatMap((rank) => groups.get(rank) ?? []);
	} else if (sort === 'distance') {
		sorted = [...items].sort((a, b) => {
			const x = a.km ?? Number.POSITIVE_INFINITY;
			const y = b.km ?? Number.POSITIVE_INFINITY;

			return x === y ? a.i - b.i : x < y ? -1 : 1;
		});
	}

	const limit = pageSize(params.limit, 24, 60);
	const first = offset(params.cursor);

	return {
		page: sorted.slice(first, first + limit).map((item) => item.view),
		total: sorted.length,
		cursor: first + limit < sorted.length ? String(first + limit) : undefined
	};
}
