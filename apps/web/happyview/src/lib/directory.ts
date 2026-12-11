// Shared by the directory's query scripts: their params, the SQL they build, the root's projects and listed DJs, and
// the sets of the accounts that manage projects.
//
// HappyView reads the records from its record store, which is Postgres, keeps each record as JSON text (so SQL reads it
// through record::jsonb), and answers within its time limit only when a query names the accounts it reads: one that
// narrows by collection alone, or by uri, which the store computes from did, collection and rkey when it's read, reads
// every record. So every query here starts from the root's own records, or from accounts those name. Text is compared
// and sorted COLLATE "C", byte by byte, and lowered that way too (Postgres's lower() would also lower non-ASCII letters,
// which the scripts' asciiLower doesn't). A query that fits happyview.db goes through it instead, since that also runs
// under `hpy happyview test`.
import db, { type RecordEnvelope } from 'happyview.db';
import sql from 'happyview.sql';
import type { projectView, setView } from 'happyview:lexicons/computer.localnetwork.directory.defs';
import type { Record as ProjectRecord } from 'happyview:lexicons/computer.localnetwork.project';
import { compareBytes } from './checks';

export const PROJECT = 'computer.localnetwork.project';

export const EPK = 'computer.localnetwork.epk';

export const SET = 'computer.localnetwork.dj.set';

export const FOLLOW = 'computer.localnetwork.follow';

export const PROFILE = 'computer.localnetwork.profile';

/** The root's listing of a DJ, keyed by their DID. */
export const DJ_LISTING = 'computer.localnetwork.listing.profile';

export const DJ_PROFILE = 'computer.localnetwork.dj.profile';

/** A DJ's performer URI: their profile. */
export const profileUri = (did: string) => `at://${did}/${PROFILE}/self`;

/** Newest first, then by URI so ties have a stable order. */
const RECENT = ` ORDER BY (record::jsonb ->> 'createdAt') COLLATE "C" DESC, uri COLLATE "C"`;

/** One of the root's projects as the queries answer with it. */
export type ProjectView = Omit<projectView, 'record'> & { record: ProjectRecord };

// Params ----------------------------------------------------------------------------------------------------------

// HappyView checks each param against the lexicon before a script sees it: an array param is a list even when it's
// given once, and no longer than its maxLength, an integer an integer, and a missing one with a default the default.

/** A string param, or undefined when it's missing or empty. */
export function text(value: string | undefined): string | undefined {
	return value || undefined;
}

/** An integer param, or undefined when it's missing. */
export function integer(value: number | undefined): number | undefined {
	return Number.isInteger(value) ? value : undefined;
}

/** A page size: `fallback` when missing, otherwise clamped to 1..max. */
export function pageSize(value: number | undefined, fallback: number, max: number): number {
	return Math.max(1, Math.min(max, integer(value) ?? fallback));
}

/** How many results a page's cursor says come before it: a whole number above 0, else 0. */
export function offset(cursor: string | undefined): number {
	const value = /^\s*\+?\d+\s*$/.test(cursor ?? '') ? Number(cursor) : 0;

	return Number.isSafeInteger(value) && value > 0 ? value : 0;
}

/** `values` without repeats, in the order asked for, each found in `byKey` (the rest left out). */
export function inOrder<T>(values: readonly string[], byKey: Map<string, T>): T[] {
	return [...new Set(values)].flatMap((key) => {
		const found = byKey.get(key);

		return found === undefined ? [] : [found];
	});
}

/** `value` when it's a list, otherwise none: a record script checks a list by its items, so an empty JSON object passes. */
export function list<T>(value: readonly T[] | undefined): readonly T[] {
	return Array.isArray(value) ? value : [];
}

// SQL -------------------------------------------------------------------------------------------------------------

export type SqlValue = string | number | boolean;

/** An SQL condition and its placeholders' values. */
export type Condition = { clause: string; values: SqlValue[] };

/** SQL placeholders for an IN list of `count` values. */
export function marks(count: number): string {
	return Array.from({ length: count }, () => '?').join(', ');
}

/**
 * Runs `statement` with `args`, a row each. Postgres numbers its placeholders, and the statements here are built from
 * fragments that each use ?, so this numbers them in order. No other ? appears in their SQL. Postgres also folds
 * unquoted names to lowercase, so a column read by a camelCase name is aliased in quotes.
 */
export async function query<Row extends { [column: string]: unknown }>(
	statement: string,
	args: readonly SqlValue[]
): Promise<Row[]> {
	let n = 0;

	const rows = await sql.raw(
		statement.replaceAll('?', () => `$${++n}`),
		[...args]
	);

	// SAFETY: each caller's Row names the columns its own SELECT returns, with the types Postgres gives them.
	return rows as Row[];
}

/** An at:// URI's DID, collection and record key, or undefined without all three. */
export function uriParts(uri: string): [did: string, collection: string, rkey: string] | undefined {
	const parts = /^at:\/\/([^/]+)\/([^/]+)\/([^/]+)$/.exec(uri);

	return parts ? [parts[1], parts[2], parts[3]] : undefined;
}

/**
 * An SQL condition keeping the records at `uris` (with columns named `prefix` + 'did' and so on, '' or an alias and a
 * dot) and its placeholders' values. It matches each URI's did, collection and rkey, which the store finds by its
 * index, so a URI without all three matches nothing. It's an OR per URI, so it's for lists as short as the lexicons' 25.
 */
export function atUris(uris: readonly string[], prefix: string): Condition {
	const either: string[] = [];
	const values: SqlValue[] = [];

	for (const uri of uris) {
		const parts = uriParts(uri);

		if (!parts) continue;
		either.push(`(${prefix}did = ? AND ${prefix}collection = ? AND ${prefix}rkey = ?)`);
		values.push(...parts);
	}

	return { clause: `(${either.length > 0 ? either.join(' OR ') : 'false'})`, values };
}

// Projects --------------------------------------------------------------------------------------------------------

/**
 * The root account's project records, narrowed by `where` (SQL starting with ' AND ', its placeholders filled from
 * `args`) and sorted by `order` (newest first by default).
 */
export async function projects(
	root: string,
	where: string,
	args: readonly SqlValue[],
	order = RECENT
): Promise<ProjectView[]> {
	const rows = await query<{ uri: string; cid: string; record: string }>(
		`SELECT uri, cid, record FROM happyview_records WHERE did = ? AND collection = ?${where}${order}`,
		[root, PROJECT, ...args]
	);

	return rows.map((row) => ({ uri: row.uri, cid: row.cid, record: JSON.parse(row.record) }));
}

/**
 * A project the db library read, as a projectView. A record HappyView wrote itself has no CID until the network echoes
 * it, which raw SQL reads as an empty one.
 */
function projectOf(envelope: RecordEnvelope): ProjectView {
	// SAFETY: the project record script keeps only records whose fields have the types the lexicon gives them.
	return { uri: envelope.uri, cid: envelope.cid ?? '', record: envelope.record as ProjectRecord };
}

/** One of the root's projects by URI, or undefined when the URI names anything else or nothing. */
export async function rootProject(root: string, uri: string): Promise<ProjectView | undefined> {
	const [did, collection] = uriParts(uri) ?? [];

	if (did !== root || collection !== PROJECT) return undefined;

	const found = await db.get(uri);

	return found ? projectOf(found) : undefined;
}

/** Sorts projects newest or oldest first by createdAt (which the project record script makes a string), then by URI. */
export function byCreated(order: 'newest' | 'oldest'): (a: ProjectView, b: ProjectView) => number {
	return (a, b) => {
		const created = compareBytes(a.record.createdAt, b.record.createdAt);

		return (order === 'newest' ? -created : created) || compareBytes(a.uri, b.uri);
	};
}

/**
 * Every one of the root's projects whose `field` is `value`, a page of the db library's at a time, in the order it
 * reads them (callers sort).
 */
export async function rootProjects(root: string, field: string, value: string): Promise<ProjectView[]> {
	const out: ProjectView[] = [];
	let cursor: string | null | undefined;

	do {
		const page = await db.records(PROJECT).did(root).where(field, '=', value).limit(100).cursor(cursor).run();

		for (const envelope of page.records) out.push(projectOf(envelope));
		cursor = page.cursor;
	} while (cursor);

	return out;
}

/**
 * SQL for the managers a project record (`column`) lists, a row each. Managers that aren't a list count as none, rather
 * than failing the query: the project record script checks a list by its items, so it keeps an empty JSON object as an
 * empty list.
 */
export function managersOf(column: string): string {
	const listed = `${column}::jsonb -> 'managers'`;

	return `jsonb_array_elements_text(CASE WHEN left((${listed})::text, 1) = '[' THEN ${listed} END)`;
}

/** SQL true when a project record (`column`) has no managers, read as managersOf reads them. */
export function unclaimed(column: string): string {
	return `NOT EXISTS (SELECT FROM ${managersOf(column)})`;
}

/**
 * The accounts that manage one of the root's projects (an active one, with `active`), each once, without the
 * `inactive` ones: the accounts whose records the directory reads beyond the root's own. `inactive` is a query's param
 * of the accounts the app found deactivated, taken down, suspended or deleted, since HappyView keeps a deactivated
 * account's records.
 */
export async function managers(root: string, active: boolean, inactive: readonly string[] = []): Promise<string[]> {
	const rows = await query<{ did: string }>(
		`SELECT DISTINCT m AS did FROM happyview_records, ${managersOf('record')} AS m WHERE did = ? AND collection = ?${
			active ? ` AND record::jsonb ->> 'status' = 'active'` : ''
		} ORDER BY 1`,
		[root, PROJECT]
	);

	const skipped = new Set(inactive);

	return rows.map((row) => row.did).filter((did) => !skipped.has(did));
}

/**
 * The DIDs of the DJs listed: the root lists each by their DID as its key, and their profile has the performer section
 * on. Read first, so the queries after name the accounts they read. `inactive` is a query's param of the accounts the
 * app found deactivated, taken down, suspended or deleted, left out since HappyView keeps a deactivated account's
 * records.
 */
export async function listedDjs(root: string, inactive: readonly string[] = []): Promise<string[]> {
	const listings = await query<{ rkey: string }>(
		'SELECT rkey FROM happyview_records WHERE did = ? AND collection = ?',
		[root, DJ_LISTING]
	);

	if (listings.length === 0) return [];

	const rows = await query<{ did: string }>(
		`SELECT did FROM happyview_records WHERE did IN (${marks(listings.length)})` +
			` AND collection = ? AND rkey = 'self' AND left((record::jsonb -> 'performer')::text, 1) = '{'` +
			' ORDER BY did COLLATE "C"',
		[...listings.map((row) => row.rkey), PROFILE]
	);

	const skipped = new Set(inactive);

	return rows.map((row) => row.did).filter((did) => !skipped.has(did));
}

// Sets ------------------------------------------------------------------------------------------------------------

/** A stored set's view fields (as JSON) as a setView, with `uri` and `cid`. */
export function setViewOf(record: string, uri: string, cid: string): setView {
	return { ...JSON.parse(record), uri, cid };
}

/**
 * SQL for a stored set's view fields: its record without the tracklist, who it was played with, where to listen and its
 * event, which only the DJ sets block reads, the named tracks the support queries count, or the sources and createdAt
 * only locallibrary reads (through getRecords).
 */
export const SET_FIELDS =
	`(record::jsonb - 'tracks' - 'playedWith' - 'links' - 'recording' - 'event' - 'namedTracks'` +
	` - 'sources' - 'createdAt')::text AS record`;

/**
 * Sets as setViews: the set record script stores each one's view fields, tracklist, and named tracks. It keeps every
 * account's, so only sets by accounts that manage one of the root's projects, in any status, and aren't `inactive`, are
 * read here. Narrowed (with `where` on a set aliased s) and sorted like projects(), with `order` required.
 */
export async function sets(
	root: string,
	where: string,
	args: readonly SqlValue[],
	order: string,
	inactive: readonly string[] = []
): Promise<setView[]> {
	const djs = await managers(root, false, inactive);

	if (djs.length === 0) return [];

	const rows = await query<{ uri: string; cid: string; record: string }>(
		`SELECT uri, cid, ${SET_FIELDS} FROM happyview_records AS s WHERE s.did IN (${marks(djs.length)}) AND s.collection = ?${where}${order}`,
		[...djs, SET, ...args]
	);

	return rows.map((row) => setViewOf(row.record, row.uri, row.cid));
}
