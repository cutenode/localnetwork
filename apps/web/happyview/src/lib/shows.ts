// The shows the directory lists: those by a current manager of the active root project they name.
import type { showView } from 'happyview:lexicons/computer.localnetwork.directory.defs';
import { managers, marks, PROJECT, query, type SqlValue } from './directory';
import { meters } from './geo';

const SHOW = 'computer.localnetwork.show';

/**
 * SQL (starting with ' AND ') for a show, aliased s, that hasn't ended. One without an end stays on for 12 hours after
 * it starts, through the night. The show record script keeps only times Postgres reads, with their UTC offsets, so this
 * compares instants.
 */
export const UPCOMING =
	` AND coalesce((s.record::jsonb ->> 'endsAt')::timestamptz,` +
	` (s.record::jsonb ->> 'startsAt')::timestamptz + interval '12 hours') > now()`;

/** A showRows row: the show's, then its project's. */
export type ShowRow = {
	uri: string;
	cid: string;
	record: string;
	latE6: number;
	lngE6: number;
	projectUri: string;
	projectCid: string;
	project: string;
};

/** The FROM and WHERE of a statement over shows, and its placeholders' values. */
type ShowsFrom = { from: string; values: SqlValue[] };

/**
 * The FROM and WHERE of showRows and showCount, for shows by `djs`, and its placeholders' values. A show names its
 * project by URI, so the join takes the project's rkey from the end of it and checks the rest is the root's.
 */
function showsFrom(root: string, djs: readonly string[]): ShowsFrom {
	// What every one of the root's project URIs starts with.
	const rootProjects = `at://${root}/${PROJECT}/`;

	return {
		from:
			` FROM happyview_records s JOIN happyview_records p ON p.did = ? AND p.collection = ?` +
			` AND p.rkey = substr(s.record::jsonb ->> 'project', length(?) + 1)` +
			` AND s.record::jsonb ->> 'project' = ? || p.rkey` +
			` WHERE s.did IN (${marks(djs.length)}) AND s.collection = ? AND p.record::jsonb ->> 'status' = 'active'` +
			` AND p.record::jsonb -> 'managers' @> jsonb_build_array(s.did)`,
		values: [root, PROJECT, rootProjects, rootProjects, ...djs, SHOW]
	};
}

/**
 * Shows (aliased s) by a current manager of the active root project they name (aliased p), other than the `inactive`
 * ones, narrowed by `where` (SQL starting with ' AND ') and followed by `order` (ORDER BY and LIMIT, or ''), their
 * placeholders filled from `args`. Each row has the show's record and the project's as JSON, so callers decode only the
 * rows they return.
 */
export async function showRows(
	root: string,
	where: string,
	args: readonly SqlValue[],
	order: string,
	inactive: readonly string[] = []
): Promise<ShowRow[]> {
	const djs = await managers(root, true, inactive);

	if (djs.length === 0) return [];

	const { from, values } = showsFrom(root, djs);

	return query<ShowRow>(
		`SELECT s.uri, s.cid, s.record,` +
			` (s.record::jsonb #>> '{location,latE6}')::bigint AS "latE6",` +
			` (s.record::jsonb #>> '{location,lngE6}')::bigint AS "lngE6",` +
			` p.uri AS "projectUri", p.cid AS "projectCid", p.record AS project${from}${where}${order}`,
		[...values, ...args]
	);
}

/** How many shows showRows would return for `where` and `args`, without reading them. */
export async function showCount(root: string, where: string, args: readonly SqlValue[]): Promise<number> {
	const djs = await managers(root, true);

	if (djs.length === 0) return 0;

	const { from, values } = showsFrom(root, djs);
	const [{ n }] = await query<{ n: number }>(`SELECT count(*) AS n${from}${where}`, [...values, ...args]);

	return n;
}

/** A showRows row as a showView, `km` from the searched place when there was one. */
export function showViewOf(row: ShowRow, km?: number): showView {
	return {
		uri: row.uri,
		cid: row.cid,
		record: JSON.parse(row.record),
		project: { uri: row.projectUri, cid: row.projectCid, record: JSON.parse(row.project) },
		distanceM: km === undefined ? undefined : meters(km)
	};
}
