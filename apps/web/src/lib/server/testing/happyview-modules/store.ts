import { parse } from 'libpg-query';
import * as sqlparser from '@guanmingchiu/sqlparser-ts';
import type { JsonObject, JsonValue } from '@atproto/lex-json';
import { z } from 'zod';

/**
 * The functions HappyView 3 lets plugin raw SQL call on Postgres, from `ALWAYS_FORBIDDEN_FUNCTIONS` and
 * `PLUGIN_SQL_FUNCTIONS`
 * (https://github.com/gamesgamesgamesgamesgames/happyview/blob/v3.0.0-beta.25/src/raw_sql_guard.rs#L162). It refuses the
 * forbidden ones everywhere, and anything not allowed (or of a schema other than public or pg_catalog) unless the SQL
 * runs on a least-privileged login pool. The dev container checks that, and the hosted store's route didn't, so the
 * scripts keep to it.
 */
const PLUGIN_SQL = {
	forbidden: new Set([
		'set_config',
		'query_to_xml',
		'query_to_xmlschema',
		'query_to_xml_and_xmlschema',
		'cursor_to_xml',
		'cursor_to_xmlschema',
		'ts_stat',
		'ts_rewrite',
		'dblink',
		'dblink_exec',
		'dblink_connect',
		'dblink_connect_u',
		'pg_advisory_lock',
		'pg_advisory_lock_shared',
		'pg_advisory_unlock',
		'pg_advisory_unlock_shared',
		'pg_advisory_unlock_all',
		'pg_try_advisory_lock',
		'pg_try_advisory_lock_shared',
		'lo_import',
		'lo_export',
		'lo_create',
		'lo_creat',
		'lo_unlink',
		'lo_from_bytea',
		'lo_put',
		'lo_get',
		'lo_open',
		'lowrite',
		'loread',
		'pg_read_file',
		'pg_read_binary_file',
		'pg_ls_dir',
		'pg_stat_file'
	]),
	allowed: new Set([
		'count',
		'sum',
		'avg',
		'min',
		'max',
		'coalesce',
		'nullif',
		'greatest',
		'least',
		'lower',
		'upper',
		'length',
		'char_length',
		'trim',
		'btrim',
		'ltrim',
		'rtrim',
		'substr',
		'substring',
		'left',
		'right',
		'replace',
		'concat',
		'concat_ws',
		'split_part',
		'position',
		'strpos',
		'starts_with',
		'format',
		'md5',
		'encode',
		'regexp_replace',
		'abs',
		'round',
		'ceil',
		'ceiling',
		'floor',
		'mod',
		'power',
		'sign',
		'now',
		'statement_timestamp',
		'clock_timestamp',
		'date_trunc',
		'to_timestamp',
		'to_char',
		'to_date',
		'extract',
		'date_part',
		'age',
		'make_timestamptz',
		'row_number',
		'rank',
		'dense_rank',
		'json_extract_path_text',
		'jsonb_extract_path_text',
		'json_array_length',
		'jsonb_array_length',
		'json_build_object',
		'jsonb_build_object',
		'json_build_array',
		'jsonb_build_array',
		'to_json',
		'to_jsonb',
		'jsonb_array_elements',
		'jsonb_array_elements_text',
		'jsonb_object_keys',
		'array_agg',
		'string_agg',
		'jsonb_agg',
		'json_agg',
		'unnest'
	])
};

/** A function call in Postgres's parse tree, as libpg-query writes it: its name, schema first when it has one. */
const FUNC_CALL = /"FuncCall":\{"funcname":(\[(?:\{"String":\{"sval":"(?:[^"\\]|\\.)*"\}\},?)*\])/g;

const FUNC_NAME = z.array(z.object({ String: z.object({ sval: z.string() }) }));

/**
 * Refuses `sql` for the functions it calls, as HappyView's check_postgres_plugin_sql does, reading them from
 * Postgres's own parser (libpg_query, which HappyView uses too), so a cast, an operator or coalesce isn't a call.
 */
async function checkFunctions(sql: string): Promise<void> {
	const tree = JSON.stringify(
		await parse(sql).catch((error: Error) => {
			throw new Error(`could not parse SQL: ${error.message}`, { cause: error });
		})
	);

	for (const [, names] of tree.matchAll(FUNC_CALL)) {
		const parts = FUNC_NAME.parse(JSON.parse(names)).map(({ String: { sval } }) => sval);
		const func = parts.join('.');
		const name = parts[parts.length - 1].toLowerCase();
		const schema = parts.length > 1 ? parts[0].toLowerCase() : 'public';

		if (PLUGIN_SQL.forbidden.has(name)) throw new Error(`raw SQL cannot call the function '${func}'`);

		if (schema !== 'public' && schema !== 'pg_catalog')
			throw new Error(`raw SQL cannot call '${func}' (schema '${parts[0]}' is not allowed)`);

		if (!PLUGIN_SQL.allowed.has(name))
			throw new Error(`raw SQL cannot call the function '${func}'; it is not on the plugin SQL allowlist`);
	}
}

/** sqlparser's WASM, loaded as this module is imported (about 20 ms). */
await sqlparser.init();

/** A statement sqlparser parsed as a query. */
const QUERY = z.object({ Query: z.unknown() });

/**
 * Whether HappyView 3 can tell `sql` is read-only: sqlparser 0.62, the version HappyView builds with, parses it in the
 * generic dialect into queries only. HappyView also checks each query's CTEs, INTO and locks, which no script writes.
 */
function isReadOnly(sql: string): boolean {
	try {
		return sqlparser.parse(sql, 'generic').every((statement) => QUERY.safeParse(statement).success);
	} catch {
		return false;
	}
}

/** The record views, which the store answers alone: a query reading one can't read any other table. */
const RECORD_VIEWS = new Set(['happyview_records', 'happyview_record_refs']);

/** Postgres type OIDs by how sqlx's `try_get` chain reads them: text, then integer, then real, then boolean. */
const TEXT_TYPES = new Set([18, 19, 25, 705, 1042, 1043]);

const INTEGER_TYPES = new Set([20, 21, 23]);

const REAL_TYPES = new Set([700, 701]);

const BOOLEAN = 16;

/** Postgres's text for each of those, which the modules read themselves, rather than PGlite's JavaScript values. */
export const AS_TEXT = Object.fromEntries(
	[...TEXT_TYPES, ...INTEGER_TYPES, ...REAL_TYPES, BOOLEAN].map((type) => [type, (text: string) => text])
);

/** A query's rows as Postgres answers them, each a value per column, with the columns' names and types. */
type Rows = { fields: { name: string; dataTypeID: number }[]; rows: (string | null)[][] };

/** One FakeHappyView's tables in the Postgres every instance in the process shares. */
export type Database = { query(statement: string, params: unknown[]): Promise<Rows> };

/**
 * The internal tables HappyView 3 lets raw SQL name (`ALLOWED_INTERNAL_TABLES` in its src/raw_sql_guard.rs); it
 * refuses SQL naming any other `happyview_*` table, such as its backfill jobs or the records table behind the view, so
 * a script can't come to depend on one.
 */
const READABLE_TABLES = new Set([
	'happyview_records',
	'happyview_record_refs',
	'happyview_records_by_collection',
	'happyview_labels',
	'happyview_lexicons',
	'happyview_jobs'
]);

/**
 * `sql.raw(sql, params)` on `db`: refuses what the record store refuses (at once, before any query, or for the
 * functions it calls once Postgres has parsed it), then runs it.
 */
export function rawQuery(db: Database, sql: string, params: unknown[]): Promise<Rows> {
	const tables = new Set(sql.match(/\bhappyview_\w+/gi)?.map((table) => table.toLowerCase()));
	const internal = [...tables].find((table) => !READABLE_TABLES.has(table));

	if (internal) throw new Error(`raw SQL cannot reference the protected internal HappyView table '${internal}'`);

	const readsRecords = [...tables].some((table) => RECORD_VIEWS.has(table));

	if (readsRecords && [...tables].some((table) => !RECORD_VIEWS.has(table)))
		throw new Error('FORBIDDEN: a query that reads the record views reads no other table');

	// HappyView refuses a query it can't parse as read-only as a write to the claimed records it names
	// (src/raw_sql_guard.rs), and its parser can't read some Postgres: MATERIALIZED, or a cast before COLLATE.
	if (readsRecords && !isReadOnly(sql))
		throw new Error(
			'FORBIDDEN: writes to records of a collection stored outside this instance must go through save_local'
		);

	return checkFunctions(sql).then(() => db.query(sql, params));
}

/**
 * Rows as HappyView's `row_to_json` gives them to a TypeScript script: every column, read like sqlx's `try_get` chain
 * (text, then integer, then real, then boolean), and null for a NULL or a type the chain can't read.
 */
export function rowObjects({ fields, rows }: Rows): JsonObject[] {
	return rows.map((row) =>
		Object.fromEntries(
			fields.map(({ name, dataTypeID: type }, column): [string, JsonValue] => {
				const value = row[column];

				if (value === null) return [name, null];

				if (TEXT_TYPES.has(type)) return [name, value];

				if (INTEGER_TYPES.has(type) || REAL_TYPES.has(type)) return [name, Number(value)];

				return [name, type === BOOLEAN ? value === 't' : null];
			})
		)
	);
}

/** A `happyview.db` chain's lazy steps, as db.ts collects them. */
const RECORDS = z.object({
	collection: z.string(),
	where: z.array(z.tuple([z.string(), z.string(), z.union([z.string(), z.number(), z.boolean()])])),
	sort: z.tuple([z.string(), z.enum(['asc', 'desc']).optional()]).optional(),
	limit: z.number().int().positive().optional(),
	cursor: z.string().optional(),
	did: z.string().optional()
});

export type RecordsSpec = z.input<typeof RECORDS>;

/** The comparisons `where` takes, as SQL. */
const OPERATORS = new Map([
	['=', '='],
	['!=', '<>'],
	['>', '>'],
	['<', '<'],
	['>=', '>='],
	['<=', '<=']
]);

/** The text matches `where` takes, which compare a field's text whatever it holds. */
const MATCHES = new Map([
	['like', 'LIKE'],
	['not like', 'NOT LIKE'],
	['ilike', 'ILIKE']
]);

const RECORDS_FROM = `FROM happyview_records_v2 v JOIN happyview_dids d ON d.id = v.did_id
	JOIN happyview_collections c ON c.id = v.collection_id`;

const ENVELOPE = `SELECT 'at://' || d.did || '/' || c.nsid || '/' || v.rkey AS uri, d.did, c.nsid AS collection,
	v.rkey, v.cid, to_char(v.indexed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US') || '+00:00' AS indexed_at,
	v.body AS record`;

/** happyview.db's envelopes for rows of the records view, each with its body as stored. */
function envelopes({ fields, rows }: Rows): JsonObject[] {
	return rows.map((row) => {
		const envelope: JsonObject = {};

		fields.forEach(({ name }, column) => {
			const value = row[column];

			if (value === null) return;

			// SAFETY: the store holds only the JSON FakeHappyView wrote as a body.
			envelope[name] = name === 'record' ? (JSON.parse(value) as JsonValue) : value;
		});

		return envelope;
	});
}

/**
 * `happyview.db`'s call for a chain, as v3's `records_query` and `records_count` run it (src/record_store/query.rs):
 * `run` answers a page of envelopes (`{ uri, did, collection, rkey, cid, indexed_at, record }`, the body as stored),
 * at most `limit` (20 by default, 100 at most), with a cursor whenever the page is full; `count` how many match;
 * `first` the first envelope or null. A `where` compares the field's JSON with its value's JSON, so a string matches
 * only a string; `like`, `not like` and `ilike` compare the field's text. Records come newest first, or by `sort`
 * (descending unless asked otherwise). A spec it refuses throws at once, before any query.
 */
export function readRecords(db: Database, call: 'run' | 'count' | 'first', chain: RecordsSpec): Promise<JsonValue> {
	const spec = RECORDS.parse(chain);
	const values: (string | number | string[])[] = [spec.collection];
	const bind = (value: (typeof values)[number]) => `$${values.push(value)}`;
	const where = ['c.nsid = $1'];

	if (spec.did !== undefined) where.push(`d.did = ${bind(spec.did)}`);

	const field = (path: string) => `v.body::jsonb #> ${bind(path.replaceAll(/\[(\d+)\]/g, '.$1').split('.'))}::text[]`;

	for (const [path, op, value] of spec.where) {
		const match = MATCHES.get(op.toLowerCase());
		const operator = OPERATORS.get(op);

		if (match) where.push(`(${field(path)}) #>> '{}' ${match} ${bind(String(value))}`);
		else if (operator) where.push(`${field(path)} ${operator} CAST(${bind(JSON.stringify(value))} AS jsonb)`);
		else throw new Error(`BAD_INPUT: invalid filter op '${op}'`);
	}

	const from = ` ${RECORDS_FROM} WHERE ${where.join(' AND ')}`;
	const [sortField, direction = 'desc'] = spec.sort ?? [];
	const nulls = direction === 'asc' ? 'NULLS FIRST' : 'NULLS LAST';
	const sort = sortField === undefined ? '' : `${field(sortField)} ${direction.toUpperCase()} ${nulls}, `;
	const order = ` ORDER BY ${sort}v.created_at DESC, v.id DESC`;

	if (call === 'count') return db.query(`SELECT count(*)${from}`, values).then(({ rows }) => Number(rows[0][0] ?? 0));

	if (call === 'first')
		return db.query(`${ENVELOPE}${from}${order} LIMIT 1`, values).then((rows) => envelopes(rows)[0] ?? null);

	const offset = spec.cursor === undefined ? 0 : Number(Buffer.from(spec.cursor, 'base64').toString());

	if (!Number.isSafeInteger(offset) || offset < 0)
		throw new Error('BAD_INPUT: invalid cursor: request the first page again');
	const limit = Math.max(1, Math.min(100, spec.limit ?? 20));

	return db.query(`${ENVELOPE}${from}${order} LIMIT ${bind(limit)} OFFSET ${bind(offset)}`, values).then((rows) => {
		const records = envelopes(rows);
		const cursor = Buffer.from(String(offset + limit)).toString('base64');

		// HappyView sends a cursor whenever the page is full, so the last page can come back empty.
		return records.length === limit ? { records, cursor } : { records };
	});
}

/** The `get`s asked of a database that its next read answers: each AT URI's did, collection and rkey. */
type Gets = { wanted: string[][]; found: Promise<Map<JsonObject[string], JsonObject>> };

const gets = new WeakMap<Database, Gets>();

/** A read of the gets asked of `db` until it starts, once the script's calls in progress have all asked. */
function getsOf(db: Database): Gets {
	const wanted: string[][] = [];

	const found = Promise.resolve().then(async () => {
		gets.delete(db);
		const column = (at: number) => wanted.map((parts) => parts[at]);

		const rows = await db.query(
			`${ENVELOPE} ${RECORDS_FROM} WHERE (d.did, c.nsid, v.rkey) IN (SELECT * FROM unnest($1::text[], $2::text[], $3::text[]))`,
			[column(0), column(1), column(2)]
		);

		return new Map(envelopes(rows).map((envelope) => [envelope.uri, envelope]));
	});

	const batch = { wanted, found };
	gets.set(db, batch);

	return batch;
}

/**
 * `happyview.db`'s `get(uri)`: the envelope of the record at that AT URI, or null. The gets a script asks for at once
 * (`Promise.all` over URIs) share one query, since a query costs PGlite much more than the rows it reads.
 */
export async function readRecord(db: Database, uri: string): Promise<JsonObject | null> {
	const [, ...parts] = /^at:\/\/([^/]+)\/([^/]+)\/([^/]+)$/.exec(uri) ?? [];

	if (!parts.length) throw new Error(`BAD_INPUT: invalid AT URI '${uri}'`);
	const batch = gets.get(db) ?? getsOf(db);
	batch.wanted.push(parts);

	return (await batch.found).get(uri) ?? null;
}
