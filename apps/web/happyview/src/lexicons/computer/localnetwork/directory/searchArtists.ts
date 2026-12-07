// Artists whose name has the search text in it (every artist without one), most supported first.
import type { QueryCtx } from 'happyview:ctx';
import type { Output, Params } from 'happyview:lexicons/computer.localnetwork.directory.searchArtists';
import { normalizeName } from '../../../../lib/checks';
import { pageSize, type SqlValue, text } from '../../../../lib/directory';
import { rootDid } from '../../../../lib/env';
import { artistViewOf, queryPlays, rankArtists } from '../../../../lib/supports';

export default async function handle(input: Params, ctx: QueryCtx): Promise<Output> {
	const q = text(input.q);
	const limit = pageSize(input.limit, 25, 50);
	const args: SqlValue[] = q ? [normalizeName(q), limit] : [limit];

	const { rows } = await queryPlays<{ id: string; name: string; supports: number; djCount: number }>(
		rootDid(ctx.env),
		`, matched AS (SELECT * FROM plays WHERE artistId IN (SELECT artistId FROM plays${q ? ' WHERE strpos(artistKey, ?) > 0' : ''}))` +
			rankArtists('matched') +
			` SELECT a.artistId AS id, n.artistName AS name, a.supports, a.djCount AS "djCount" FROM topArtists AS a` +
			` JOIN artistNames AS n ON n.artistId = a.artistId` +
			` ORDER BY a.supports DESC, a.djCount DESC, a.artistId COLLATE "C"`,
		args,
		input.inactive
	);

	return { artists: rows.map(artistViewOf) };
}
