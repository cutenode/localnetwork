// One artist's supports: each of their tracks DJs played, most supported first, with every play (newest first), and
// the DJs who played them.
//
// Asked for by `mbid`, or by `name`, which finds the artist that name is filed under (the name alone when some plays
// have no MBID for it, otherwise its MBID's).
import type { QueryCtx } from 'happyview:ctx';
import type {
	play,
	setView,
	supportedTrack,
	trackPlays
} from 'happyview:lexicons/computer.localnetwork.directory.defs';
import type { Output, Params } from 'happyview:lexicons/computer.localnetwork.directory.getArtist';
import { musicBrainzId, normalizeName } from '../../../../lib/checks';
import { marks, query, SET, SET_FIELDS, setViewOf, text } from '../../../../lib/directory';
import { rootDid } from '../../../../lib/env';
import { artistViewOf, MAX_SUPPORTS_PER_DJ, queryPlays, trackViewOf } from '../../../../lib/supports';

const MAX_PLAYS = 1000;

/** A play of the artist's: its track's supports, and the artist's totals on every row. */
type Row = {
	artistId: string;
	name: string;
	artistSupports: number;
	djCount: number;
	id: string;
	supports: number;
	uri: string;
	did: string;
	startSeconds: number | null;
	/** The track's JSON on the first row of each track. */
	track: string | null;
};

export default async function handle(input: Params, ctx: QueryCtx): Promise<Output> {
	const root = rootDid(ctx.env);
	const given = text(input.mbid);
	const id = given && musicBrainzId(given);
	const name = text(input.name);
	// A name finds an artist only when no MBID was given at all, even an empty one.
	const wanted = id ? `mbid:${id}` : name && input.mbid === undefined ? normalizeName(name) : undefined;

	if (!wanted) return { tracks: [], djs: [] };

	const find = id
		? 'SELECT ?::text AS artistId'
		: `SELECT artistId FROM plays WHERE artistKey = ? GROUP BY artistId ORDER BY artistId LIKE 'name:%' DESC,` +
			` count(*) DESC, artistId COLLATE "C" LIMIT 1`;

	const { rows } = await queryPlays<Row>(
		root,
		`, wanted AS (${find})` +
			// Every credit of every play of theirs, which the supports count.
			`, credited AS (SELECT * FROM plays WHERE artistId = (SELECT artistId FROM wanted))` +
			// A track can credit an artist twice, so the plays listed are one row per set and position, under the name
			// that sorts first.
			`, mine AS (SELECT DISTINCT ON (setUri, position) * FROM credited` +
			` ORDER BY setUri, position, artistName COLLATE "C")` +
			`, perDj AS (SELECT did, least(count(DISTINCT trackId), ${MAX_SUPPORTS_PER_DJ}) AS n FROM credited` +
			` GROUP BY did)` +
			`, counts AS (SELECT trackId, count(DISTINCT did) AS supports, max(date COLLATE "C") AS last` +
			` FROM credited GROUP BY trackId)` +
			` SELECT (SELECT artistId FROM wanted) AS "artistId",` +
			` (SELECT artistName FROM mine GROUP BY artistName` +
			` ORDER BY count(*) DESC, max(date COLLATE "C") DESC, artistName COLLATE "C" LIMIT 1) AS name,` +
			` (SELECT sum(n) FROM perDj)::bigint AS "artistSupports", (SELECT count(*) FROM perDj) AS "djCount",` +
			` m.trackId AS id, c.supports, m.setUri AS uri, m.did, m.startSeconds AS "startSeconds",` +
			// The track as its latest play names it, once per track rather than on every row.
			` CASE WHEN row_number() OVER (PARTITION BY m.trackId` +
			` ORDER BY m.date COLLATE "C" DESC, m.setUri COLLATE "C", m.position) = 1 THEN m.track::text END AS track` +
			` FROM mine AS m JOIN counts AS c ON c.trackId = m.trackId` +
			` ORDER BY c.supports DESC, c.last DESC, m.trackId COLLATE "C", m.date COLLATE "C" DESC,` +
			` m.setUri COLLATE "C", m.position LIMIT ?`,
		[wanted, MAX_PLAYS],
		input.inactive
	);

	if (rows.length === 0) return { tracks: [], djs: [] };

	// Rows come grouped by track. Sets and DJs repeat, so each is read once, after.
	const tracks = new Map<
		string,
		{ track?: supportedTrack; plays: { did: string; uri: string; startSeconds?: number }[] }
	>();

	const uris = new Set<string>();
	const dids = new Set<string>();

	for (const row of rows) {
		let current = tracks.get(row.id);

		if (!current) {
			current = { plays: [] };
			tracks.set(row.id, current);
		}

		if (row.track) current.track = trackViewOf(row.id, row.track, row.supports);
		current.plays.push({ did: row.did, uri: row.uri, startSeconds: row.startSeconds ?? undefined });
		uris.add(row.uri);
		dids.add(row.did);
	}

	// HappyView computes a record's uri when it's read, so a condition on uri reads every record. The sets are read by
	// their DJs and rkeys instead, which an index finds, and any other set that pairing turns up is left out.
	const sets = await query<{ uri: string; cid: string; record: string }>(
		`SELECT uri, cid, ${SET_FIELDS} FROM happyview_records WHERE collection = ? AND did IN (${marks(dids.size)})` +
			` AND rkey IN (${marks(uris.size)})`,
		[SET, ...dids, ...[...uris].map((uri) => uri.slice(uri.lastIndexOf('/') + 1))]
	);

	const setsByUri = new Map<string, setView>();

	for (const row of sets) if (uris.has(row.uri)) setsByUri.set(row.uri, setViewOf(row.record, row.uri, row.cid));

	const [first] = rows;

	return {
		artist: artistViewOf({
			id: first.artistId,
			name: first.name,
			supports: first.artistSupports,
			djCount: first.djCount
		}),
		tracks: [...tracks.values()].map(({ track, plays }): trackPlays => ({
			// SAFETY: the first row of every track carries its JSON, and every track has a first row.
			track: track as supportedTrack,
			// SAFETY: a set the pairing didn't find leaves its play without one.
			plays: plays.map(({ did, uri, startSeconds }): play => ({
				did,
				set: setsByUri.get(uri) as setView,
				startSeconds
			}))
		})),
		djs: [...dids].map((did) => ({ did }))
	};
}
