// How the support queries count, after 1001Tracklists' Top 101 Producers: a DJ supports a track once however often
// they play it, an artist gets at most 5 supports from one DJ, and a track charts once 3 DJs support it. A DJ is an act:
// a project, so a crew whose managers each publish the same gig counts once.
import type { supportedArtist, supportedTrack } from 'happyview:lexicons/computer.localnetwork.directory.defs';
import { managers, managersOf, marks, PROJECT, query, SET, type SqlValue } from './directory';

export const MAX_SUPPORTS_PER_DJ = 5;

export const MIN_DJS_TO_CHART = 3;

/**
 * The accounts that manage an active root project, each with their act: the first such project (by URI), so a crew's
 * managers count as one DJ. Checked on every query, since the record script only checks when a set arrives. Its
 * placeholders are the root DID and the project collection.
 */
const djsCte = () => `djs AS (
	SELECT m AS did, min(p.uri COLLATE "C") AS act
	FROM happyview_records AS p, ${managersOf('p.record')} AS m
	WHERE p.did = ? AND p.collection = ? AND p.record::jsonb ->> 'status' = 'active'
	GROUP BY m
)`;

/**
 * What follows the sets CTE in queryPlays(): every named track of the current DJs' sets as a play, a row per play and
 * artist it credits, with the track and the artist it counts for. A track is its recording MBID, else its ISRC, else
 * its credit and title; an artist is their MBID, else their name. A collaboration ("A & B", "B x A") counts for each of
 * its acts when one of them is credited alone somewhere and nothing gives the whole credit an MBID, so "Chase & Status"
 * stays one act unless a set credits "Chase" or "Status" alone. A play without an ID takes the one other plays have
 * when only one fits (an ISRC's recording, a title's recording or ISRC, a name's artist), so sets published before
 * their writer filled in IDs count with the ones after. It reads every set each time, so each query builds it once:
 * Postgres materializes a CTE used more than once. Writing MATERIALIZED would fail, since HappyView parses raw SQL with
 * sqlparser's generic dialect and refuses what it can't parse as a write. Each play keeps its track's JSON (`track`),
 * since going back to a record for a track means Postgres parsing the whole record text, tracklist and all, again:
 * dozens of times slower over long sets. A named track or its artists that aren't a list count for nothing.
 */
const PLAYS = `, listed AS (
	SELECT s.uri AS setUri, t.position, s.did, s.act, s.date, s.city, s.country,
		(t.value ->> 'startSeconds')::bigint AS startSeconds, t.value ->> 'recordingMbId' AS mbid,
		t.value ->> 'isrc' AS isrc, t.value ->> 'key' AS name,
		a.value ->> 'artistMbId' AS artistMbid, a.value ->> 'key' AS artistKey,
		a.value ->> 'artistName' AS artistName, t.value AS track,
		CASE WHEN left((a.value -> 'parts')::text, 1) = '[' THEN a.value -> 'parts' END AS parts
	FROM sets AS s, jsonb_array_elements(s.named) WITH ORDINALITY AS t(value, position),
		jsonb_array_elements(CASE WHEN left((t.value -> 'artists')::text, 1) = '[' THEN t.value -> 'artists' END) AS a
), collabs AS (
	SELECT DISTINCT c.artistKey FROM listed AS c
	WHERE c.parts IS NOT NULL
		AND c.artistKey NOT IN (SELECT artistKey FROM listed WHERE artistMbid IS NOT NULL)
		AND EXISTS (SELECT 1 FROM jsonb_array_elements(c.parts) AS p
			WHERE p.value ->> 'key' IN (SELECT artistKey FROM listed WHERE parts IS NULL))
), credits AS (
	SELECT setUri, position, did, act, date, city, country, startSeconds, mbid, isrc, name, artistMbid, artistKey,
		artistName, track
	FROM listed WHERE artistKey NOT IN (SELECT artistKey FROM collabs)
	UNION ALL
	SELECT c.setUri, c.position, c.did, c.act, c.date, c.city, c.country, c.startSeconds, c.mbid, c.isrc, c.name,
		NULL, p.value ->> 'key', p.value ->> 'artistName', c.track
	FROM listed AS c, jsonb_array_elements(c.parts) AS p
	WHERE c.artistKey IN (SELECT artistKey FROM collabs)
), isrcMbids AS (
	SELECT isrc, min(mbid) AS mbid FROM credits WHERE isrc IS NOT NULL AND mbid IS NOT NULL
	GROUP BY isrc HAVING count(DISTINCT mbid) = 1
), nameMbids AS (
	SELECT name, min(mbid) AS mbid FROM credits WHERE mbid IS NOT NULL GROUP BY name HAVING count(DISTINCT mbid) = 1
), nameIsrcs AS (
	SELECT name, min(isrc) AS isrc FROM credits WHERE isrc IS NOT NULL GROUP BY name HAVING count(DISTINCT isrc) = 1
), artistMbids AS (
	SELECT artistKey, min(artistMbid) AS mbid FROM credits WHERE artistMbid IS NOT NULL
	GROUP BY artistKey HAVING count(DISTINCT artistMbid) = 1
), plays AS (
	SELECT c.setUri, c.position, c.did, c.act, c.date, c.city, c.country, c.startSeconds, c.artistKey, c.artistName,
		c.track,
		coalesce(
			'mbid:' || coalesce(c.mbid, i.mbid, CASE WHEN c.isrc IS NULL OR ni.isrc = c.isrc THEN n.mbid END),
			'isrc:' || coalesce(c.isrc, ni.isrc),
			'name:' || c.name
		) AS trackId,
		coalesce('mbid:' || coalesce(c.artistMbid, am.mbid), 'name:' || c.artistKey) AS artistId
	FROM credits AS c
	LEFT JOIN isrcMbids AS i ON i.isrc = c.isrc
	LEFT JOIN nameMbids AS n ON n.name = c.name
	LEFT JOIN nameIsrcs AS ni ON ni.name = c.name
	LEFT JOIN artistMbids AS am ON am.artistKey = c.artistKey
)`;

/**
 * Runs the plays CTEs, then `statement` (more CTEs, then a SELECT) with `args` for its placeholders, and returns its
 * rows and the current DJs but the `inactive` ones (managers(root, true, inactive)), with no rows when there are none,
 * so an inactive account's sets don't count. The sets are read by those DJs'
 * DIDs, which the store finds by its index. Each set's record is parsed once, in a subquery that OFFSET 0 keeps
 * Postgres from folding into the one that reads it, which would parse it again for every field.
 */
export async function queryPlays<Row extends { [column: string]: unknown }>(
	root: string,
	statement: string,
	args: readonly SqlValue[],
	inactive: readonly string[] = []
): Promise<{ rows: Row[]; djs: string[] }> {
	const djs = await managers(root, true, inactive);

	if (djs.length === 0) return { rows: [], djs };

	const rows = await query<Row>(
		`WITH ${djsCte()}, sets AS (SELECT uri, did, act,` +
			` CASE WHEN left((r -> 'namedTracks')::text, 1) = '[' THEN r -> 'namedTracks' END AS named,` +
			` r ->> 'date' AS date, r #>> '{location,locality}' AS city,` +
			` upper((r #>> '{location,country}') COLLATE "C") AS country` +
			` FROM (SELECT s.uri, s.did, d.act, s.record::jsonb AS r` +
			` FROM happyview_records AS s JOIN djs AS d ON d.did = s.did WHERE s.did IN (${marks(djs.length)})` +
			` AND s.collection = ? OFFSET 0) AS parsed)${PLAYS}${statement}`,
		[root, PROJECT, ...djs, SET, ...args]
	);

	return { rows, djs };
}

/**
 * Continues queryPlays' CTEs, once `source` (a CTE of plays rows) is defined, with `topArtists` (the artists in it by
 * supports: each act's distinct tracks of theirs, at most MAX_SUPPORTS_PER_DJ, summed; its placeholder is the limit)
 * and `artistNames` (each one's name as plays credit it most).
 */
export function rankArtists(source: string): string {
	return (
		`, perAct AS (SELECT artistId, act, least(count(DISTINCT trackId), ${MAX_SUPPORTS_PER_DJ}) AS n` +
		` FROM ${source} GROUP BY artistId, act)` +
		`, topArtists AS (SELECT artistId, sum(n)::bigint AS supports, count(*) AS djCount FROM perAct` +
		` GROUP BY artistId ORDER BY supports DESC, djCount DESC, artistId COLLATE "C" LIMIT ?)` +
		`, artistNames AS (SELECT artistId, artistName FROM (SELECT artistId, artistName, row_number() OVER` +
		` (PARTITION BY artistId ORDER BY count(*) DESC, max(date COLLATE "C") DESC, artistName COLLATE "C") AS rank` +
		` FROM plays WHERE artistId IN (SELECT artistId FROM topArtists) GROUP BY artistId, artistName) AS ranked` +
		` WHERE rank = 1)`
	);
}

/** The ID a play's artist or track counts under, without its `mbid:` prefix when it's an MBID. */
const mbidIn = (id: string) => /^mbid:(.+)$/s.exec(id)?.[1];

/** An artist's row: their ID, the name plays credit them as most, their supports, and how many DJs gave them. */
export function artistViewOf(row: { id: string; name: string; supports: number; djCount: number }): supportedArtist {
	return { name: row.name, mbid: mbidIn(row.id), supports: row.supports, djCount: row.djCount };
}

/** A named track, as a set's record script keeps it. */
type NamedTrack = {
	title: string;
	artist?: string;
	isrc?: string;
	artists: { artistName: string; artistMbId?: string }[];
};

/** A track (JSON, as a set has it) as a supportedTrack, with its id and `supports`. */
export function trackViewOf(id: string, encoded: string, supports: number): supportedTrack {
	// Only a track whose artists are a list has a credits row (PLAYS), and every play's track comes from one.
	const track: NamedTrack = JSON.parse(encoded);

	return {
		id,
		title: track.title,
		artist: track.artist,
		artists: track.artists.map((artist) => ({ name: artist.artistName, mbid: artist.artistMbId })),
		recordingMbId: mbidIn(id),
		isrc: /^isrc:(.+)$/s.exec(id)?.[1] ?? track.isrc,
		supports
	};
}
