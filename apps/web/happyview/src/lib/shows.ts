// The shows the directory lists: a listed DJ's own, which name their profile. Only the DJ announces their own shows.
// A show is a sidecar of the calendar event under its record key, which holds its times and place.
import type { showView } from 'happyview:lexicons/computer.localnetwork.directory.defs';
import { listedDjs, marks, PROFILE, query, type SqlValue, uriParts } from './directory';
import { meters } from './geo';
import { listedProfiles } from './performers';

const SHOW = 'computer.localnetwork.show';

const EVENT = 'community.lexicon.calendar.event';

/**
 * A Postgres regular expression for an RFC 3339 time with its UTC offset, every field in range (leap days, and no year
 * 0): what Postgres reads as a timestamptz. Calendar events are kept as written, and one time Postgres can't read
 * would fail the whole query. It has no ?, since query() numbers every ? as a placeholder.
 */
const INSTANT =
	'^((000[1-9]|00[1-9][0-9]|0[1-9][0-9]{2}|[1-9][0-9]{3})-' +
	'((0[13578]|1[02])-(0[1-9]|[12][0-9]|3[01])|(0[469]|11)-(0[1-9]|[12][0-9]|30)|02-(0[1-9]|1[0-9]|2[0-8]))' +
	'|([0-9]{2}(0[48]|[2468][048]|[13579][26])|(0[48]|[2468][048]|[13579][26])00)-02-29)' +
	'T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]([.][0-9]+){0,1}(Z|[+-](0[0-9]|1[0-5]):[0-5][0-9])$';

/** A decimal degree as a JSON string, short enough that its E6 integer fits, with no ? either. */
const DEGREE = '^"-{0,1}[0-9]{1,3}([.][0-9]{1,15}){0,1}"$';

/** The event's (aliased e) `field` as a timestamptz, or NULL when Postgres couldn't read it as one. */
const instant = (field: string) =>
	`CASE WHEN e.record::jsonb ->> '${field}' ~ '${INSTANT}' THEN (e.record::jsonb ->> '${field}')::timestamptz END`;

/** The geo location's (aliased g) `field` as an E6 integer, or NULL when it isn't a decimal degree string. */
const e6 = (field: string) =>
	`CASE WHEN (g.value -> '${field}')::text ~ '${DEGREE}'` +
	` THEN round((g.value ->> '${field}')::numeric * 1000000)::bigint END`;

/**
 * The FROM after a show (aliased s): its calendar event (e), and t with the event's start and end (timestamptz) and
 * its first geo location's coordinates (E6 integers). A show without an event, or whose event has no geo location,
 * has no row. Its one placeholder is the event's collection.
 */
const WITH_EVENT =
	` JOIN happyview_records AS e ON e.did = s.did AND e.collection = ? AND e.rkey = s.rkey` +
	` CROSS JOIN LATERAL (SELECT ${instant('startsAt')} AS "startsAt", ${instant('endsAt')} AS "endsAt",` +
	` ${e6('latitude')} AS "latE6", ${e6('longitude')} AS "lngE6"` +
	` FROM jsonb_array_elements(CASE WHEN left((e.record::jsonb -> 'locations')::text, 1) = '['` +
	` THEN e.record::jsonb -> 'locations' END) WITH ORDINALITY AS g(value, i)` +
	` WHERE g.value ->> '$type' = 'community.lexicon.location.geo' ORDER BY g.i LIMIT 1) AS t`;

/**
 * SQL (starting with ' AND ') for a show whose event hasn't ended. One without an end stays on for 12 hours after it
 * starts, through the night.
 */
export const UPCOMING = ` AND coalesce(t."endsAt", t."startsAt" + interval '12 hours') > now()`;

/** SQL ordering shows soonest first. */
export const SOONEST = ` ORDER BY t."startsAt", s.uri COLLATE "C"`;

/** SQL for a show's coordinates as E6 integers, for withinBox. */
export const SHOW_PLACE = { latE6: 't."latE6"', lngE6: 't."lngE6"' } as const;

/** A showRows row: the show's, its calendar event's, and the performer it names. */
export type ShowRow = {
	uri: string;
	cid: string;
	record: string;
	event: string;
	latE6: number;
	lngE6: number;
	performer: string;
};

/**
 * Shows (aliased s) by a listed DJ whose calendar event has a start and coordinates Postgres reads, narrowed by `where`
 * (SQL starting with ' AND ') and followed by `order` (ORDER BY and LIMIT, or ''), their placeholders filled from
 * `args`. The shows are read by their authors' DIDs: the listed DJs' other than the `inactive` ones (see listedDjs).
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
		`SELECT s.uri, s.cid, s.record, e.record AS event, t."latE6", t."lngE6",` +
			` s.record::jsonb ->> 'performer' AS performer` +
			` FROM happyview_records AS s${WITH_EVENT} WHERE s.did IN (${marks(djs.length)}) AND s.collection = ?` +
			` AND s.record::jsonb ->> 'performer' = 'at://' || s.did || '/' || ? || '/self'` +
			` AND t."startsAt" IS NOT NULL AND t."latE6" IS NOT NULL AND t."lngE6" IS NOT NULL${where}${order}`,
		[EVENT, ...djs, SHOW, PROFILE, ...args]
	);
}

/**
 * `page`'s shows (a showRows row each, `km` from the searched place when there was one) as showViews, each with its
 * calendar event and its DJ's view. A DJ who stopped being listed since showRows read them is left out.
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
				event: JSON.parse(row.event),
				performer: performer.view,
				distanceM: km === undefined ? undefined : meters(km)
			}
		];
	});
}
