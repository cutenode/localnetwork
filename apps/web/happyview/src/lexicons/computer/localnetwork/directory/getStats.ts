// Directory totals across every status, and the genres and cities of active projects, most common first.
import type { QueryCtx } from 'happyview:ctx';
import type { Output } from 'happyview:lexicons/computer.localnetwork.directory.getStats';
import type { facet, place } from 'happyview:lexicons/computer.localnetwork.directory.defs';
import { PROJECT, query, unclaimed } from '../../../../lib/directory';
import { rootDid } from '../../../../lib/env';

const WHERE = ' WHERE collection = ? AND did = ?';

const ACTIVE = `${WHERE} AND record::jsonb ->> 'status' = 'active'`;

const CITY = `(record::jsonb #>> '{profile,location,city}')`;

const COUNTRY = `upper((record::jsonb #>> '{profile,location,country}') COLLATE "C")`;

export default async function handle(_input: { [param: string]: never }, ctx: QueryCtx): Promise<Output> {
	const base = [PROJECT, rootDid(ctx.env)];

	const [totals] = await query<{ total: number; active: number; unclaimed: number; cityCount: number }>(
		`SELECT count(*) AS total,` +
			` count(CASE WHEN record::jsonb ->> 'status' = 'active' THEN 1 END) AS active,` +
			` count(CASE WHEN ${unclaimed('record')} THEN 1 END) AS unclaimed,` +
			` count(DISTINCT ${CITY} || '|' || ${COUNTRY}) AS "cityCount"` +
			` FROM happyview_records${WHERE}`,
		base
	);

	const genres = await query<facet>(
		`SELECT genre AS value, count(*) AS count` +
			` FROM happyview_records, jsonb_array_elements_text(CASE WHEN left((record::jsonb #> '{profile,genres}')::text, 1)` +
			` = '[' THEN record::jsonb #> '{profile,genres}' ELSE '[]' END) AS genre${ACTIVE}` +
			` GROUP BY genre ORDER BY count DESC, lower(genre COLLATE "C"), genre COLLATE "C"`,
		base
	);

	const cities = await query<place>(
		`SELECT city, country, count(*) AS count FROM (SELECT ${CITY} AS city, ${COUNTRY} AS country` +
			` FROM happyview_records${ACTIVE}) AS active GROUP BY city, country` +
			` ORDER BY count DESC, lower(city COLLATE "C"), city COLLATE "C", country COLLATE "C"`,
		base
	);

	return { ...totals, genres, cities };
}
