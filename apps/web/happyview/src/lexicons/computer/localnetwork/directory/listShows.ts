// Upcoming shows, soonest first, or nearest first and then soonest. SQL narrows by performer, follower, and a bounding box
// around the place, and pages when it can; the script measures exact distances, then sorts and pages the rest.
import type { QueryCtx } from 'happyview:ctx';
import type { Output, Params } from 'happyview:lexicons/computer.localnetwork.directory.listShows';
import { FOLLOW, integer, marks, offset, pageSize, type SqlValue, text } from '../../../../lib/directory';
import { rootDid } from '../../../../lib/env';
import { distanceKm, point, withinBox } from '../../../../lib/geo';
import { type ShowRow, showRows, showViews, UPCOMING } from '../../../../lib/shows';

const SOONEST = ` ORDER BY (s.record::jsonb ->> 'startsAt')::timestamptz, s.uri COLLATE "C"`;

export default async function handle(input: Params, ctx: QueryCtx): Promise<Output> {
	const where = [UPCOMING];
	const args: SqlValue[] = [];

	const filter = (clause: string, values: readonly SqlValue[]) => {
		where.push(` AND ${clause}`);
		args.push(...values);
	};

	const performers = input.performers ?? [];

	if (performers.length > 0) filter(`s.record::jsonb ->> 'performer' IN (${marks(performers.length)})`, performers);

	const follower = text(input.follower);

	if (follower)
		filter(
			`s.record::jsonb ->> 'performer' IN` +
				` (SELECT record::jsonb ->> 'subject' FROM happyview_records WHERE did = ? AND collection = ?)`,
			[follower, FOLLOW]
		);

	const near = point(input.latE6, input.lngE6);
	const radius = near && integer(input.radiusKm);

	if (near && radius !== undefined) {
		const { clause, values } = withinBox(near, radius, 's.record', 'location');

		filter(clause, values);
	}

	const byDistance = near !== undefined && text(input.sort) === 'distance';
	const limit = pageSize(input.limit, 30, 100);
	const after = offset(input.cursor);

	// Without an exact radius or a distance sort, SQL's order is the answer, so it reads only this page and one more row
	// to tell whether there's a next one.
	const paged = radius === undefined && !byDistance;

	if (paged) args.push(limit + 1, after);

	const root = rootDid(ctx.env);

	const rows = await showRows(
		root,
		where.join(''),
		args,
		paged ? `${SOONEST} LIMIT ? OFFSET ?` : SOONEST,
		input.inactive
	);

	const items: { row: ShowRow; km?: number; i: number }[] = [];

	for (const [i, row] of rows.entries()) {
		const km = near && distanceKm(near, row.latE6, row.lngE6);

		if (radius === undefined || (km !== undefined && km <= radius)) items.push({ row, km, i });
	}

	// SQL already sorted soonest first; ties keep that order.
	if (byDistance) items.sort((a, b) => (a.km === b.km ? a.i - b.i : (a.km ?? 0) < (b.km ?? 0) ? -1 : 1));

	const first = paged ? 0 : after;

	return {
		shows: await showViews(root, items.slice(first, first + limit)),
		cursor: first + limit < items.length ? String(after + limit) : undefined
	};
}
