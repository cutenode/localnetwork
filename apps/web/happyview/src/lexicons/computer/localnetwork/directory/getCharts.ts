// The most supported tracks and artists in sets played between two days, optionally in one city, and the cities the
// current DJs have sets from.
//
// A track charts once MIN_DJS_TO_CHART DJs support it, and an artist's supports only count tracks that chart. Tracks
// and artists come from one statement, so the plays are built once.
import type { QueryCtx } from 'happyview:ctx';
import type { place, supportedArtist, supportedTrack } from 'happyview:lexicons/computer.localnetwork.directory.defs';
import type { Output, Params } from 'happyview:lexicons/computer.localnetwork.directory.getCharts';
import { marks, pageSize, query, SET, type SqlValue, text } from '../../../../lib/directory';
import { rootDid } from '../../../../lib/env';
import { artistViewOf, MIN_DJS_TO_CHART, queryPlays, rankArtists, trackViewOf } from '../../../../lib/supports';

/** A day param, or undefined when it isn't one. */
const day = (value: string | undefined) => {
	const given = text(value);

	return given && /^\d{4}-\d{2}-\d{2}$/.test(given) ? given : undefined;
};

/** A row of tracks, then artists, the other kind's columns null. */
type Row =
	| { kind: 'track'; id: string; supports: number; track: string }
	| { kind: 'artist'; id: string; supports: number; djCount: number; name: string };

export default async function handle(input: Params, ctx: QueryCtx): Promise<Output> {
	const root = rootDid(ctx.env);
	let where = '';
	const args: SqlValue[] = [];
	const since = day(input.since);
	const before = day(input.before);
	const city = text(input.city);
	const country = text(input.country);

	if (since) {
		where += ' AND date COLLATE "C" >= ?';
		args.push(since);
	}

	if (before) {
		where += ' AND date COLLATE "C" < ?';
		args.push(before);
	}

	// pg_c_utf8 (Postgres 17's builtin collation, so no ICU) lowers letters in every script, where "C" lowers A to Z only.
	if (city && country) {
		where +=
			' AND lower(city COLLATE pg_c_utf8) = lower((?::text) COLLATE pg_c_utf8) AND country = upper((?::text) COLLATE "C")';
		args.push(city, country);
	}

	const limit = pageSize(input.limit, 50, 100);

	args.push(limit, limit);

	const { rows, djs } = await queryPlays<Row>(
		root,
		`, played AS (SELECT * FROM plays WHERE 1 = 1${where})` +
			`, charted AS (SELECT trackId, count(DISTINCT did) AS supports, max(date COLLATE "C") AS last FROM played` +
			` GROUP BY trackId HAVING count(DISTINCT did) >= ${MIN_DJS_TO_CHART})` +
			`, topTracks AS (SELECT * FROM charted ORDER BY supports DESC, last DESC, trackId COLLATE "C" LIMIT ?)` +
			// The track as its latest play names it.
			`, latestTracks AS (SELECT DISTINCT ON (trackId) trackId, track FROM plays` +
			` WHERE trackId IN (SELECT trackId FROM topTracks) ORDER BY trackId, date COLLATE "C" DESC,` +
			` setUri COLLATE "C", position)` +
			`, supported AS (SELECT * FROM played WHERE trackId IN (SELECT trackId FROM charted))` +
			rankArtists('supported') +
			` SELECT 'track' AS kind, t.trackId COLLATE "C" AS id, t.supports, t.last, NULL::bigint AS "djCount",` +
			` NULL AS name, l.track::text AS track FROM topTracks AS t JOIN latestTracks AS l ON l.trackId = t.trackId` +
			` UNION ALL SELECT 'artist', a.artistId COLLATE "C", a.supports, NULL, a.djCount, n.artistName, NULL` +
			` FROM topArtists AS a JOIN artistNames AS n ON n.artistId = a.artistId` +
			` ORDER BY kind DESC, supports DESC, last DESC NULLS LAST, "djCount" DESC NULLS LAST, id`,
		args,
		input.inactive
	);

	// The cities the current DJs have sets with named tracks from (a first one, `-> 0`, only a list has).
	const places =
		djs.length === 0
			? []
			: await query<place>(
					`SELECT min(city COLLATE "C") AS city, country, count(*) AS count FROM (SELECT` +
						` record::jsonb #>> '{location,locality}' AS city,` +
						` upper((record::jsonb #>> '{location,country}') COLLATE "C") AS country` +
						` FROM happyview_records WHERE collection = ? AND did IN (${marks(djs.length)})` +
						` AND record::jsonb -> 'namedTracks' -> 0 IS NOT NULL) AS s` +
						` WHERE city IS NOT NULL AND country IS NOT NULL` +
						` GROUP BY lower(city COLLATE pg_c_utf8), country` +
						` ORDER BY count DESC, lower(city COLLATE pg_c_utf8), country COLLATE "C" LIMIT 100`,
					[SET, ...djs]
				);

	const tracks: supportedTrack[] = [];
	const artists: supportedArtist[] = [];

	for (const row of rows)
		if (row.kind === 'track') tracks.push(trackViewOf(row.id, row.track, row.supports));
		else artists.push(artistViewOf(row));

	return { tracks, artists, places };
}
