import { type LexiconDoc, Lexicons, type LexXrpcParameters, ValidationError } from '@atproto/lexicon';
import type { JsonObject, JsonValue } from '@atproto/lex-json';
import { LEXICON_DOCS, lexicons, REFERENCED_DOCS } from '../atproto/lexicons';
import type { JsonRecord } from '../atproto/repo-client';
import { Client } from 'pg';
import { inject } from 'vitest';
import { z } from 'zod';
import { inRun, type Run, type Web } from './happyview-modules/run';
import type { Database } from './happyview-modules/store';

export type { Web };

/**
 * HappyView's records as the hosted instance's record store keeps them, in Postgres: a table keyed by account and
 * collection ids, behind the view scripts read, whose `uri` is computed from did, collection and rkey when it's read,
 * whose `record` is text, and whose timestamps read as text in UTC.
 */
const SCHEMA = `CREATE TABLE happyview_dids (id serial PRIMARY KEY, did text NOT NULL UNIQUE);
CREATE TABLE happyview_collections (id serial PRIMARY KEY, nsid text NOT NULL UNIQUE);
CREATE TABLE happyview_records_v2 (
	id bigserial PRIMARY KEY,
	did_id integer NOT NULL REFERENCES happyview_dids (id),
	collection_id integer NOT NULL REFERENCES happyview_collections (id),
	rkey text NOT NULL,
	cid text NOT NULL,
	body text NOT NULL,
	indexed_at timestamptz,
	created_at timestamptz NOT NULL DEFAULT now(),
	UNIQUE (did_id, collection_id, rkey)
);
CREATE VIEW happyview_records AS
	SELECT 'at://' || d.did || '/' || c.nsid || '/' || v.rkey AS uri, d.did, c.nsid AS collection, v.rkey,
		v.body AS record, v.cid,
		to_char(v.indexed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US') || '+00:00' AS indexed_at,
		to_char(v.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US') || '+00:00' AS created_at
	FROM happyview_records_v2 v
	JOIN happyview_dids d ON d.id = v.did_id
	JOIN happyview_collections c ON c.id = v.collection_id`;

/** A failed run, as HappyView's `AppError::ScriptError` reports it. */
class ScriptError extends Error {
	/** Always a runtime error: a script that doesn't build or has no handle() never gets past `pnpm happyview:check`. */
	readonly errorType = 'runtime';
}

/**
 * What handle() returned: which of the three kinds HappyView tells apart (nothing, an object, anything else), and the
 * JSON it makes of it.
 */
type ScriptResult = { kind: 'none' | 'object' | 'other'; value: JsonValue };

/** handle()'s two arguments. */
type Call = { input: JsonValue; ctx: JsonObject };

// What's left of a JSON value once the other kinds are ruled out. Object.prototype.toString reads the type without
// calling a `toString` or `valueOf` key of the value's own, which a record can have.
const isText = <T>(value: T): value is Extract<T, string> =>
	Object.prototype.toString.call(value) === '[object String]';

const isNumber = <T>(value: T): value is Extract<T, number> =>
	Object.prototype.toString.call(value) === '[object Number]';

/**
 * One Postgres for every FakeHappyView in the process: the one its worker slot's test files share (pglite.setup.ts),
 * connected as a test file imports this. It answers with Postgres's text for every column, which the modules read
 * themselves (store.ts's rowObjects).
 */
const postgres = new Client({
	connectionString: `postgres://postgres@${inject('postgres')[Number(process.env.VITEST_POOL_ID) - 1]}/postgres`,
	types: { getTypeParser: () => (text: string) => text }
});

await postgres.connect();

// Each file starts from an empty database: the schemas the slot's earlier files made go.
await postgres.query(`DO $$ DECLARE s text; BEGIN
	FOR s IN SELECT nspname FROM pg_namespace WHERE nspname LIKE 'fake\\_%' LOOP EXECUTE format('DROP SCHEMA %I CASCADE', s); END LOOP;
END $$`);

/**
 * A TypeScript script's handle(input, ctx), its module's default export. It answers in JSON, or with nothing; HappyView
 * reads anything else (a function, say) as a runtime error.
 */
type Handler = (input: JsonValue, ctx: JsonObject) => JsonValue | undefined | Promise<JsonValue | undefined>;

/**
 * The TypeScript scripts by trigger: the HappyView project's (happyview/src/lexicons/, `<nsid as folders>.ts` for a
 * query and `.index.ts` for a record script), the dashboard's record scripts for other authorities' collections
 * (happyview/dashboard/<nsid>.ts), and the ones this harness's tests run (happyview-fixtures/, laid out like the
 * project). All load as a test file imports this: loaded on a script's first run instead, a test's first query waited
 * on the dev server, which early in a full run on a busy CI runner took it past the test's timeout. vite.config.ts points the HappyView modules they import at
 * happyview-modules/. An instance runs one only while it has the script's lexicon, as HappyView reads a script beside
 * its lexicon, so the fixtures stay out of the app's tests.
 */
const HANDLERS = new Map(
	Object.entries(
		import.meta.glob<Handler>(
			['/happyview/src/lexicons/**/*.ts', '/happyview/dashboard/*.ts', './happyview-fixtures/**/*.ts', '!**/*.test.ts'],
			{ import: 'default', eager: true }
		)
	).map(([path, handle]) => {
		const dashboard = /\/dashboard\/(.+)\.ts$/.exec(path)?.[1];

		if (dashboard) return [`record.index:${dashboard}`, handle];
		const [, nsid = '', index] = /(?:lexicons|fixtures)\/(.+?)(\.index)?\.ts$/.exec(path) ?? [];

		return [`${index ? 'record.index' : 'xrpc.query'}:${nsid.replaceAll('/', '.')}`, handle];
	})
);

/**
 * Calls a TypeScript script's handle(input, ctx) the way HappyView's TypeScript interpreter does: on copies of its
 * arguments, with the modules it imports acting on `run`, and its return value read as JSON, where undefined and null
 * are both nothing. A throw is a runtime error. Nothing counts its instructions, which Node can't: `pnpm
 * happyview:test` checks the project's scripts against the budget under QuickJS.
 */
async function runTypeScript(handle: Handler, run: Run, { input, ctx }: Call): Promise<ScriptResult> {
	try {
		const returned = await inRun(run, () => handle(structuredClone(input), structuredClone(ctx)));
		// SAFETY: what JSON.parse makes is JSON. What JSON.stringify can't write (a function, say) throws here instead.
		const value = JSON.parse(JSON.stringify(returned ?? null)) as JsonValue;
		const scalar = isText(value) || isNumber(value) || value === true || value === false;

		return { kind: value === null ? 'none' : scalar ? 'other' : 'object', value };
	} catch (error) {
		throw new ScriptError(error instanceof Error ? error.message : String(error));
	}
}

let schemas = 0;

type Param = LexXrpcParameters['properties'][string];

/** A param's text as the type the lexicon gives it, the way HappyView 3's coerce_param reads it. */
function coerce(
	key: string,
	value: string | string[],
	def: Param | Extract<Param, { type: 'array' }>['items']
): JsonValue {
	if (def.type === 'array') return [value].flat().map((item) => coerce(key, item, def.items));

	// A repeated param the lexicon doesn't declare as an array stays a list, which the lexicon check then refuses.
	if (Array.isArray(value)) return value;

	if (def.type === 'integer') {
		if (!/^[+-]?\d+$/.test(value)) throw new ValidationError(`${key} must be an integer`);

		return Number(value);
	}

	if (def.type !== 'boolean') return value;

	if (value === 'true' || value === '1') return true;

	if (value === 'false' || value === '0') return false;
	throw new ValidationError(`${key} must be a boolean`);
}

/**
 * The input HappyView 3 gives a query script: its parse_query_params (a `+` reads as a space, a key given once is a
 * string and a repeated one a list of strings), then each param the lexicon declares coerced to its type (an array
 * even when given once) and checked against the lexicon, with defaults filled in. Throws a ValidationError for params
 * the lexicon refuses, which HappyView answers with a 400.
 */
function readParams(query: string, nsid: string, schema: LexXrpcParameters | undefined, checker: Lexicons) {
	const decode = (text: string) => {
		try {
			return decodeURIComponent(text.replaceAll('+', ' '));
		} catch {
			return '';
		}
	};

	const values = new Map<string, string[]>();

	for (const pair of query.split('&')) {
		if (!pair) continue;
		const split = pair.indexOf('=');
		const key = decode(split < 0 ? pair : pair.slice(0, split));
		values.set(key, [...(values.get(key) ?? []), split < 0 ? '' : decode(pair.slice(split + 1))]);
	}

	const params = Object.fromEntries(
		values.entries().map(([key, list]) => {
			const value = list.length === 1 ? list[0] : list;
			const def = schema?.properties[key];

			return [key, def ? coerce(key, value, def) : value];
		})
	);

	// SAFETY: the lexicon check only fills in defaults, which are JSON too.
	return (checker.assertValidXrpcParams(nsid, params) ?? params) as Record<string, JsonValue>;
}

/** The schema the shared Postgres's search path names, and the statements' turns on its one connection. */
let searchPath: string | undefined;

let turns: Promise<unknown> = Promise.resolve();

/**
 * Runs `use` once every statement before it has, so no other instance's statement comes between it and the search
 * path it set.
 */
function takeTurn<T>(use: (client: Client) => Promise<T>): Promise<T> {
	const next = turns.then(async () => use(postgres));
	turns = next.catch(() => undefined);

	return next;
}

/**
 * A schema of its own in the shared Postgres, made on its first query since most tests never make one, which every
 * statement runs in. The search path changes only when the instance asking does, since wrapping each statement in a
 * transaction to set it took twice as long as the statement.
 */
function database(): Database {
	const schema = `fake_${(schemas += 1)}`;
	let ready: Promise<void> | undefined;

	const start = () =>
		takeTurn(async (client) => {
			await client.query(`CREATE SCHEMA ${schema}; SET search_path TO ${schema}; ${SCHEMA}`);
			searchPath = schema;
		});

	return {
		async query(statement, params) {
			await (ready ??= start());

			return takeTurn(async (client) => {
				if (searchPath !== schema) await client.query(`SET search_path TO ${schema}`);
				searchPath = schema;

				return client.query<(string | null)[]>({ text: statement, values: params, rowMode: 'array' });
			});
		}
	};
}

/** POST /admin/backfill's body, for one collection: up to 500 accounts in `dids`, and `did` added to them. */
const BACKFILL = z.object({
	collection: z.string(),
	dids: z.array(z.string()).max(500).optional(),
	did: z.string().optional()
});

/** A Jetstream commit as HappyView sees it. `record` is null for a delete. */
export type RecordEvent = { did: string; collection: string; rkey: string; cid: string; record: JsonRecord | null };

/** A record stored as it is, without running its record script. */
export type SeededRecord = RecordEvent & { record: JsonRecord };

/**
 * An in-process HappyView for unit tests. Everything under test is the real scripts: the HappyView project's
 * TypeScript (happyview/) and the dashboard's record scripts, run in Node so coverage counts them. This stands in for
 * the Rust plumbing of the HappyView happyview.toml pins only: query param parsing and lexicon checks, handle(input, ctx) and the
 * modules the scripts import (with `web` answering their HTTP requests), record script outcomes, and backfills of a
 * list of accounts. Raw SQL runs on Postgres (PGlite) the way the hosted instance's record store answers it: the
 * records view with `uri` computed from did, collection and rkey and `record` as text, the tables raw SQL may name, no
 * query mixing the record views with other tables, params only as an array, and columns read as sqlx reads them. It
 * doesn't check CIDs, domains, or auth, retry a failing record script, hold scripts to HappyView's instruction and time
 * limits (`pnpm happyview:test` does, under QuickJS), time queries out (the store fails one that isn't keyed by DIDs),
 * or type params the way HappyView binds them (Postgres infers each from the SQL here).
 */
export class FakeHappyView {
	/** Collections whose record script isn't deployed yet: what arrives for one isn't kept, and nothing reads it later. */
	readonly undeployed = new Set<string>();
	/** An account's records of a collection as its PDS lists them, for backfills; without it, there are none. */
	repo?: (did: string, collection: string) => RecordEvent[];
	/**
	 * The accounts the relay lists as holding a collection (listReposByCollection), which a backfill naming no accounts
	 * re-reads; without it, there are none.
	 */
	relay?: (collection: string) => string[];
	/**
	 * Whether it refuses a backfill naming accounts, as the hosted instance does for every collection we index, since its
	 * record store backfills each as a whole.
	 */
	refusesAccounts = false;
	/** Backfill jobs' statuses by id, in the order they started. */
	private readonly jobs = new Map<string, { status: string }>();
	/** Messages scripts logged through `internal.logging`, at any level. */
	readonly logs: string[] = [];
	/** Why each failed record script run failed, as `<trigger> <errorType>: <message>`, since `ingest` carries on. */
	readonly failures: string[] = [];
	/** What answers scripts' HTTP requests; without it, nothing does. Nothing a script asks for reaches the network. */
	web?: Web;
	/** The URLs scripts asked for, in order. */
	readonly requests: string[] = [];
	private readonly db: Database;
	/**
	 * The ids its DIDs and collections have in their tables, which most records reuse. It numbers them itself, as the
	 * only writer of its tables, so a write needs no lookup.
	 */
	private readonly ids = { did: new Map<string, number>(), collection: new Map<string, number>() };
	/** The AT URIs of the records it has, so a write knows whether it's a create or an update without a query. */
	private readonly stored = new Set<string>();
	/** Its lexicons: the app's, ours and the other authorities' it reads, and any a test adds for its own scripts. */
	private readonly checker: Lexicons;
	/** The script variables scripts read as `ctx.env`, as the deploy sets them. A test can unset them. */
	readonly env: Record<string, string>;

	/**
	 * `userinputSpace` is the bug report space (USERINPUT_SPACE), unset without one. `lexicons` adds lexicons for the
	 * scripts in happyview-fixtures/, to test this plumbing with them.
	 */
	constructor(rootDid: string, options: { userinputSpace?: string; lexicons?: LexiconDoc[] } = {}) {
		const { userinputSpace, lexicons: extra = [] } = options;
		// Lexicons rewrites the refs in the docs it's given, which every other caller shares.
		this.checker = extra.length
			? new Lexicons(structuredClone([...LEXICON_DOCS, ...REFERENCED_DOCS, ...extra]))
			: lexicons;
		this.env = { ROOT_DID: rootDid };

		if (userinputSpace !== undefined) this.env.USERINPUT_SPACE = userinputSpace;
		this.db = database();
	}

	/** What HappyView's Jetstream consumer does with an event: run the record script, then store or delete. */
	async ingest(event: RecordEvent): Promise<void> {
		const { did, collection, rkey, cid, record } = event;

		const trigger = `record.index:${collection}`;
		const handler = this.handler(trigger);

		// HappyView only indexes a collection a record script handles (happyview.toml turns the others off).
		if (!handler || this.undeployed.has(collection)) return;
		const uri = `at://${did}/${collection}/${rkey}`;
		const action = !record ? 'delete' : this.stored.has(uri) ? 'update' : 'create';
		let stored: JsonValue = record;

		try {
			const input = { action, uri, did, collection, rkey, record };
			const ctx = { trigger, caller_did: did, has_pds_auth: false, collection };
			const result = await this.execute(handler, { input, ctx });

			if (result.kind === 'none') return;

			if (result.kind === 'object') stored = result.value;
		} catch (error) {
			// HappyView retries a failing script a few times, then indexes the event as if there were none.
			if (!(error instanceof ScriptError)) throw error;
			this.failures.push(`${trigger} ${error.errorType}: ${error.message}`);
		}

		if (!record) {
			// A record it never stored has nothing to delete.
			if (this.stored.delete(uri))
				await this.db.query('DELETE FROM happyview_records_v2 WHERE did_id = $1 AND collection_id = $2 AND rkey = $3', [
					this.ids.did.get(did),
					this.ids.collection.get(collection),
					rkey
				]);

			return;
		}

		await this.store([{ did, collection, rkey, cid, record: stored }]);
	}

	/**
	 * Stores records as they are, without running their record script, for tests that need records the script would keep
	 * unchanged, many of them or often.
	 */
	seed(records: SeededRecord[]): Promise<void> {
		return this.store(records);
	}

	/**
	 * Forgets its records, what scripts logged and how they failed, for a property's next run: emptying the tables costs
	 * much less than making a new instance's. A DELETE, since TRUNCATE takes PGlite about ten times as long on a table
	 * this small.
	 */
	async reset(): Promise<void> {
		await this.db.query('DELETE FROM happyview_records_v2', []);
		this.stored.clear();
		this.logs.length = 0;
		this.failures.length = 0;
	}

	/**
	 * Serves `GET /xrpc/<nsid>` from the query's script, the way HappyView does, and with `repo`, the backfill admin
	 * calls.
	 */
	readonly fetch: typeof globalThis.fetch = async (input, init) => {
		const request = new Request(input, init);
		const url = new URL(request.url);

		if (this.repo && url.pathname === '/admin/backfill' && request.method === 'POST') {
			const body = BACKFILL.parse(await request.json());
			const namesAccounts = !!body.dids?.length || body.did !== undefined;

			// The hosted instance's answer, word for word (https://github.com/gamesgamesgamesgamesgames/happyview/commit/86f9eb0).
			if (this.refusesAccounts && namesAccounts)
				return Response.json(
					{ error: `${body.collection} is backfilled as a whole, not per account` },
					{ status: 400 }
				);

			return Response.json(await this.backfill(body), { status: 201 });
		}

		if (this.repo && url.pathname === '/admin/backfill/status')
			return Response.json([...this.jobs].map(([id, job]) => ({ id, ...job })));

		const nsid = /^\/xrpc\/([^/]+)$/.exec(url.pathname)?.[1] ?? '';
		const trigger = `xrpc.query:${nsid}`;
		const handler = this.handler(trigger);
		const main = this.checker.get(nsid)?.defs.main;

		if (request.method !== 'GET' || !handler || main?.type !== 'query') {
			return Response.json({ error: 'MethodNotImplemented', message: `${nsid} is not served here` }, { status: 404 });
		}

		try {
			const params = readParams(url.search.slice(1), nsid, main.parameters, this.checker);
			const ctx = { trigger, has_pds_auth: false, method: nsid };

			return Response.json((await this.execute(handler, { input: params, ctx })).value);
		} catch (error) {
			if (error instanceof ValidationError)
				return Response.json({ error: 'InvalidRequest', message: error.message }, { status: 400 });

			if (!(error instanceof ScriptError)) throw error;

			return Response.json(
				{ error: 'script_error', errorType: error.errorType, message: error.message, method: nsid },
				{ status: 500 }
			);
		}
	};

	/**
	 * Answers query `nsid` with `input` as given, without the lexicon filling in its defaults first, for a script's
	 * fallback for a param it would otherwise always have.
	 */
	async rawQuery(nsid: string, input: JsonObject): Promise<JsonValue> {
		const trigger = `xrpc.query:${nsid}`;
		const handler = this.handler(trigger);

		if (!handler) throw new Error(`${nsid} is not served here`);

		return (await this.execute(handler, { input, ctx: { trigger, has_pds_auth: false, method: nsid } })).value;
	}

	/** Upserts records the way HappyView writes one it indexed: a new one gets its created_at, a changed one keeps it. */
	private async store(records: { did: string; collection: string; rkey: string; cid: string; record: JsonValue }[]) {
		const column = <T>(read: (record: (typeof records)[number]) => T) => records.map(read);

		// The names `ids` lacks, numbered after the ones it has: their ids, then the names.
		const added = (ids: Map<string, number>, names: string[]) => {
			const fresh = [...new Set(names)].filter((name) => !ids.has(name));

			for (const name of fresh) ids.set(name, ids.size + 1);

			return [fresh.map((name) => ids.get(name)), fresh];
		};

		const names = [
			...added(
				this.ids.did,
				column(({ did }) => did)
			),
			...added(
				this.ids.collection,
				column(({ collection }) => collection)
			)
		];

		if (names.some((list) => list.length > 0))
			await this.db.query(
				`WITH dids AS (INSERT INTO happyview_dids (id, did) SELECT * FROM unnest($1::int[], $2::text[]))
				INSERT INTO happyview_collections (id, nsid) SELECT * FROM unnest($3::int[], $4::text[])`,
				names
			);

		// By ids: joining the names made each write take PGlite about twice as long.
		await this.db.query(
			`INSERT INTO happyview_records_v2 (did_id, collection_id, rkey, cid, body, indexed_at)
			SELECT *, now() FROM unnest($1::int[], $2::int[], $3::text[], $4::text[], $5::text[])
			ON CONFLICT (did_id, collection_id, rkey) DO UPDATE
			SET body = excluded.body, cid = excluded.cid, indexed_at = excluded.indexed_at`,
			[
				column(({ did }) => this.ids.did.get(did)),
				column(({ collection }) => this.ids.collection.get(collection)),
				column(({ rkey }) => rkey),
				column(({ cid }) => cid),
				column(({ record }) => JSON.stringify(record))
			]
		);

		for (const { did, collection, rkey } of records) this.stored.add(`at://${did}/${collection}/${rkey}`);
	}

	/**
	 * Re-reads the named accounts' records of `collection` through its record script, or with none named, every account
	 * `relay` lists, as one job, then answers the way HappyView does once it has queued the job.
	 */
	private async backfill({ collection, dids = [], did }: z.infer<typeof BACKFILL>) {
		const id = `job-${this.jobs.size}`;
		this.jobs.set(id, { status: 'running' });

		// HappyView adds `did` to `dids`, ignores duplicates, and finds the accounts through the relay when none are named.
		const named = did === undefined ? dids : [...dids, did];

		for (const account of new Set(named.length ? named : (this.relay?.(collection) ?? [])))
			for (const event of this.repo?.(account, collection) ?? []) await this.ingest(event);
		this.jobs.set(id, { status: 'completed' });

		return { id, status: 'running' };
	}

	/** The script HappyView runs for `trigger`, when it has the script's lexicon, of the kind the trigger needs. */
	private handler(trigger: string): Handler | undefined {
		const [kind, nsid] = trigger.split(':');
		const type = this.checker.get(nsid)?.defs.main?.type;

		return type === (kind === 'xrpc.query' ? 'query' : 'record') ? HANDLERS.get(trigger) : undefined;
	}

	private execute(handler: Handler, { input, ctx }: Call): Promise<ScriptResult> {
		const web: Web = (url) => {
			this.requests.push(url);

			return this.web?.(url);
		};

		return runTypeScript(handler, { db: this.db, logs: this.logs, web }, { input, ctx: { ...ctx, env: this.env } });
	}
}
