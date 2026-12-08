// `happyview.sql` for the TypeScript scripts FakeHappyView runs (vite.config.ts points the specifier here): `raw`, with
// the record store's checks (store.ts). `from` isn't here, since it reads the operator's own tables and this instance
// has none.
import type { JsonObject, JsonValue } from '@atproto/lex-json';
import { z } from 'zod';
import { currentRun } from './run';
import { rawQuery, rowObjects } from './store';

/** What HappyView's host binds: strings, numbers, booleans and null. */
const PARAM = z.union([z.string(), z.number(), z.boolean(), z.null()]);

export default {
	/** Runs `sql` with Postgres's `$n` placeholders, answering its rows as objects. */
	async raw(sql: string, params?: JsonValue): Promise<JsonObject[]> {
		if (params != null && !Array.isArray(params)) throw new Error('params must be an array');

		const values = (params ?? []).map((param) => {
			const bound = PARAM.safeParse(param);

			if (!bound.success) throw new Error(`unsupported parameter type: ${JSON.stringify(param)}`);

			return bound.data;
		});

		return rowObjects(await rawQuery(currentRun().db, sql, values));
	}
};
