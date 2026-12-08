// A TypeScript query script for happyview.test.ts, which reports what it sees through the HappyView modules, or
// misbehaves on request. It imports the modules by path, as typed.index.ts does.
import type { JsonObject, JsonValue } from '@atproto/lex-json';
import { z } from 'zod';
import db from '../../../happyview-modules/db';
import http from '../../../happyview-modules/http';
import sql from '../../../happyview-modules/sql';
import tids from '../../../happyview-modules/tids';
import time from '../../../happyview-modules/time';

const THING = 'test.fake.typed';

/** A page `run()` answers, with a cursor when it's full. */
const PAGE = z.object({ cursor: z.string().optional() });

/** Its own collection's records, read through `happyview.db`'s chains. */
const things = () => db.records(THING);

export default async function handle(input: { mode?: string; q?: string }, ctx: JsonObject) {
	if (input.mode === 'fail') throw new Error('broken');

	if (input.mode === 'sql') return sql.raw(input.q ?? '', []);

	if (input.mode === 'nothing') return undefined;

	if (input.mode === 'stored') return sql.raw('SELECT rkey, record FROM happyview_records ORDER BY rkey');

	if (input.mode === 'internal') return sql.raw('SELECT count(*) AS n FROM happyview_records_v2');

	if (input.mode === 'object') return sql.raw('SELECT $1 AS one', { one: 1 });

	if (input.mode === 'nested') return sql.raw('SELECT $1 AS one', [['a']]);

	if (input.mode === 'badop') return db.records(THING).where('n', '~', 1).count();

	if (input.mode === 'http') return http.get('https://example.com/a');

	if (input.mode === 'chains') {
		const first = await things().sort('n').limit(3).run();
		const cursor = (page: JsonValue) => PAGE.parse(page).cursor;

		return {
			first,
			rest: await things().sort('n', 'desc').limit(3).cursor(cursor(first)).run(),
			all: await things().where('kind', '=', undefined).limit(undefined).run(),
			full: await things().limit(4).run(),
			after: await things()
				.limit(4)
				.cursor(cursor(await things().limit(4).run()))
				.run(),
			count: await things().count(),
			strings: await things().where('n', '=', '2').count(),
			numbers: await things().where('n', '>=', 2).count(),
			nested: await things().where('tags[0]', '=', 'b').count(),
			deep: await things().where('meta.on', '=', true).count(),
			unlike: await things().where('kind', 'not like', 'o%').count(),
			insensitive: await things().where('kind', 'ilike', 'ODD').count(),
			theirs: await things().did('did:plc:other').count(),
			top: await things().sort('n', 'asc').first(),
			none: await things().where('kind', '=', 'none').first()
		};
	}

	if (input.mode === 'db')
		return {
			page: await db.records(THING).where('kind', '=', null).sort('n', 'asc').limit(2).did('did:plc:root').run(),
			count: await db.records(THING).where('n', '>=', 2).count(),
			first: await db.records(THING).sort('n').first(),
			got: await db.get(`at://did:plc:root/${THING}/b`),
			missing: await db.get(`at://did:plc:root/${THING}/z`),
			backend: await db.backend()
		};

	return {
		input,
		ctx,
		rows: await sql.raw(
			'SELECT 1 AS one, 1.5::float8 AS half, 1.5 AS numeric, NULL AS none, $1 AS text, $2::boolean AS yes',
			['hi', true]
		),
		time: [time.to_iso8601(1757775845000), time.from_iso8601('2025-09-13T15:04:05.000Z'), time.from_iso8601('soon')],
		tid: tids.from_tid(tids.to_tid(1757775845000)),
		created: tids.from_tid(tids.create()) <= time.now()
	};
}
