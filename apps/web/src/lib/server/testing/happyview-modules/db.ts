// `happyview.db` for the TypeScript scripts FakeHappyView runs (vite.config.ts points the specifier here), over its
// record store (store.ts). `search` isn't here: no script uses it, and its ranking isn't documented closely enough to
// copy.
import type { JsonValue } from '@atproto/lex-json';
import { currentRun } from './run';
import { readRecord, readRecords, type RecordsSpec } from './store';

type Value = string | number | boolean;

type Chain = {
	where(field: string | null | undefined, op: string, value: Value | null | undefined): Chain;
	sort(field?: string | null, direction?: 'asc' | 'desc' | null): Chain;
	limit(n?: number | null): Chain;
	cursor(cursor?: string | null): Chain;
	did(did?: string | null): Chain;
	run(): Promise<JsonValue>;
	count(): Promise<JsonValue>;
	first(): Promise<JsonValue>;
};

/** A query over one collection: lazy steps that each return the chain, skipped when given nothing, then a read. */
function records(collection: string): Chain {
	const spec: RecordsSpec = { collection, where: [] };

	const chain: Chain = {
		where(field, op, value) {
			if (field != null && op != null && value != null) spec.where.push([field, op, value]);

			return chain;
		},
		sort(field, direction) {
			if (field != null) spec.sort = direction == null ? [field] : [field, direction];

			return chain;
		},
		limit(n) {
			spec.limit = n ?? undefined;

			return chain;
		},
		cursor(cursor) {
			spec.cursor = cursor ?? undefined;

			return chain;
		},
		did(did) {
			spec.did = did ?? undefined;

			return chain;
		},
		run: async () => readRecords(currentRun().db, 'run', spec),
		count: async () => readRecords(currentRun().db, 'count', spec),
		first: async () => readRecords(currentRun().db, 'first', spec)
	};

	return chain;
}

export default {
	records,
	/** One record by AT URI, or null. */
	get: async (uri: string) => readRecord(currentRun().db, uri),
	/** The record store's database, which is Postgres here as on the hosted instance. */
	backend: async () => 'postgres'
};
