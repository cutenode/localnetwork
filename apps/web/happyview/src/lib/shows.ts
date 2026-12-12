// The shows the directory lists: a listed DJ's own, which name their profile. Only the DJ announces their own shows.
import type { showView } from 'happyview:lexicons/computer.localnetwork.directory.defs';
import { listedDjs, marks, PROFILE, query, type SqlValue, uriParts } from './directory';
import { meters } from './geo';
import { listedProfiles } from './performers';

const SHOW = 'computer.localnetwork.show';

/**
 * SQL (starting with ' AND ') for a show, aliased s, that hasn't ended. One without an end stays on for 12 hours after
 * it starts, through the night. The show record script keeps only times Postgres reads, with their UTC offsets, so this
 * compares instants.
 */
export const UPCOMING =
	` AND coalesce((s.record::jsonb ->> 'endsAt')::timestamptz,` +
	` (s.record::jsonb ->> 'startsAt')::timestamptz + interval '12 hours') > now()`;

/** A showRows row: the show's, and the performer it names. */
export type ShowRow = {
	uri: string;
	cid: string;
	record: string;
	latE6: number;
	lngE6: number;
	performer: string;
};

/**
 * Shows (aliased s) by a listed DJ, narrowed by `where` (SQL starting with ' AND ') and followed by `order` (ORDER BY
 * and LIMIT, or ''), their placeholders filled from `args`. The shows are read by their authors' DIDs: the listed DJs'
 * other than the `inactive` ones (see listedDjs).
 */
export async function showRows(
	root: string,
	where: string,
	args: readonly SqlValue[],
	order: string,
	inactive: readonly string[] = []
): Promise<ShowRow[]> {
	const djs = await listedDjs(root, inactive);

	if (djs.length === 0) return [];

	return query<ShowRow>(
		`SELECT s.uri, s.cid, s.record,` +
			` (s.record::jsonb #>> '{location,latE6}')::bigint AS "latE6",` +
			` (s.record::jsonb #>> '{location,lngE6}')::bigint AS "lngE6",` +
			` s.record::jsonb ->> 'performer' AS performer` +
			` FROM happyview_records AS s WHERE s.did IN (${marks(djs.length)}) AND s.collection = ?` +
			` AND s.record::jsonb ->> 'performer' = 'at://' || s.did || '/' || ? || '/self'${where}${order}`,
		[...djs, SHOW, PROFILE, ...args]
	);
}

/**
 * `page`'s shows (a showRows row each, `km` from the searched place when there was one) as showViews, each with its
 * DJ's view. A DJ who stopped being listed since showRows read them is left out.
 */
export async function showViews(root: string, page: readonly { row: ShowRow; km?: number }[]): Promise<showView[]> {
	// Each names a DJ's profile, by the DID it's in.
	const djs = new Set(page.map(({ row }) => uriParts(row.performer)?.[0] ?? ''));
	const profiles = new Map((await listedProfiles(root, [...djs])).map((dj) => [dj.uri, dj]));

	return page.flatMap(({ row, km }) => {
		const performer = profiles.get(row.performer);

		if (!performer) return [];

		return [
			{
				uri: row.uri,
				cid: row.cid,
				record: JSON.parse(row.record),
				performer: performer.view,
				distanceM: km === undefined ? undefined : meters(km)
			}
		];
	});
}
