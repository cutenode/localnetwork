// What the record scripts' tests share: delivering records the way Jetstream would, reading back what HappyView kept,
// and records generated from a valid one, so a script meets anything a repo could hold. The test runner has no property
// testing, so the generator is seeded and a test runs a fixed number of cases: a failure names its case, and the same
// seed brings it back.
import db from 'happyview.db';
import { expect, test } from 'internal.test';
import { isString } from './records';

/** The root account, as .env.test sets ROOT_DID. */
export const ROOT = 'did:plc:root';

export type JsonObject = { [key: string]: Json };

/**
 * What became of a delivered record: whether the script let it through (`matched`) or skipped it (`skipped`), and what
 * HappyView keeps at its URI after, which a skipped update leaves as it was.
 */
export type Delivery = { uri: string; outcome: Json; kept: Json };

/**
 * Delivers `did`'s `record` of `collection` at `rkey` the way Jetstream would, or its delete when `record` is null, and
 * answers with what HappyView kept at its URI. Fails when the script does, or runs past its limits.
 */
export async function deliver(
	collection: string,
	did: string,
	rkey: string,
	record: JsonObject | null
): Promise<Delivery> {
	const response = record
		? await test.recordCreate(collection, { did, rkey, record: { $type: collection, ...record } })
		: await test.recordDelete(collection, { did, rkey });

	expect(response).toMatchObject({ status: 200, body: { errors: [] } });
	const uri = `at://${did}/${collection}/${rkey}`;

	const outcome = isObject(response.body) ? response.body.outcome : null;

	return { uri, outcome, kept: await stored(uri) };
}

/** The record HappyView keeps at `uri`, or null. */
export async function stored(uri: string): Promise<Json> {
	const found = await db.get(uri);

	// SAFETY: the record store holds JSON.
	return found ? (found.record as Json) : null;
}

const PROJECT = 'computer.localnetwork.project';

/** A valid project record, with `profile` and `fields` over the defaults. */
export const projectRecord = (profile: JsonObject = {}, fields: JsonObject = {}) => ({
	slug: 'neon-tide',
	profile: {
		name: 'Neon Tide',
		kind: 'solo',
		genres: ['techno'],
		location: { city: 'Berlin', country: 'DE', latE6: 52_520_000, lngE6: 13_405_000 },
		...profile
	},
	managers: [],
	status: 'active',
	revision: 1,
	createdBy: ROOT,
	createdAt: '2026-01-01T00:00:00.000Z',
	updatedAt: '2026-01-01T00:00:00.000Z',
	...fields
});

/** Delivers a project managed by `managers` as `did`'s (the root's by default) at `rkey`, and answers with its URI. */
export async function publishProject(rkey: string, managers: string[], did = ROOT): Promise<string> {
	return (await deliver(PROJECT, did, rkey, projectRecord({}, { managers }))).uri;
}

/** A seeded random number generator (Park and Miller's) from 0 up to 1. */
export function seeded(seed: number): () => number {
	let state = seed;

	return () => {
		state = (state * 48_271) % 2_147_483_647;

		return state / 2_147_483_647;
	};
}

/** One of `items`, by `random`. */
export const pick = <T>(random: () => number, items: readonly T[]): T => items[Math.floor(random() * items.length)];

/** Values of each JSON type, to put where a record has a value of another. */
const RETYPED: Json[] = [null, true, 7, 'x', [], {}];

type Path = (string | number)[];

const isObject = (value: Json): value is JsonObject =>
	value !== null && !Array.isArray(value) && value === Object(value);

/**
 * The path to every value inside `value`, as keys and indexes, leaving out `$type`s and what's inside a blob: a record
 * with a broken blob can't be encoded as DAG-CBOR, so no repo can hold one.
 */
function paths(value: Json): Path[] {
	const isBlob = isObject(value) && value.$type === 'blob';

	const entries: [string | number, Json][] = Array.isArray(value)
		? value.map((item, i) => [i, item])
		: isObject(value) && !isBlob
			? Object.entries(value)
			: [];

	return entries.flatMap(([at, item]) => (at === '$type' ? [] : [[at], ...paths(item).map((path) => [at, ...path])]));
}

/** What's at `path` inside `value`. */
const valueAt = (value: Json, path: Path): Json =>
	path.reduce<Json>(
		(current, at) => (Array.isArray(current) ? current[Number(at)] : isObject(current) ? current[at] : null),
		value
	);

/** `value` with what's at `path` replaced by `item`. */
function replaced(value: Json, [at, ...rest]: Path, item: Json): Json {
	const inner = (current: Json) => (rest.length > 0 ? replaced(current, rest, item) : item);

	if (Array.isArray(value)) return value.map((current, i) => (i === at ? inner(current) : current));

	// An earlier swap can have replaced what the path led into.
	return isObject(value) ? { ...value, [at]: inner(value[at] ?? null) } : value;
}

/**
 * `record` with values in it swapped for values of other JSON types, which the scripts' type checks are for: one value
 * (a top-level one as often as one anywhere, since the scripts read those most), or each by a one in eight chance.
 */
function retyped(random: () => number, record: JsonObject): Json {
	const found = paths(record);

	if (found.length === 0) return record;

	if (random() < 0.5) {
		const topLevel = found.filter((path) => path.length === 1);
		const path = random() < 0.5 && topLevel.length > 0 ? pick(random, topLevel) : pick(random, found);

		return replaced(record, path, pick(random, RETYPED));
	}

	return found.reduce<Json>(
		(value, path) => (random() < 1 / 8 ? replaced(value, path, pick(random, RETYPED)) : value),
		record
	);
}

/**
 * `record` with one list in it swapped for `{}` or one object for `[]`, which the scripts keep wherever they check a list
 * by its items.
 */
function emptied(random: () => number, record: JsonObject): Json {
	const swaps = paths(record).flatMap((path) => {
		const value = valueAt(record, path);

		return Array.isArray(value) ? [{ path, empty: {} }] : isObject(value) ? [{ path, empty: [] }] : [];
	});

	if (swaps.length === 0) return record;
	const { path, empty } = pick(random, swaps);

	return replaced(record, path, empty);
}

/** `record` as is, with values of the wrong type, or with an empty list or object of the other kind. */
export function variant(random: () => number, record: JsonObject): JsonObject {
	const roll = random();
	const value = roll < 0.2 ? record : roll < 0.75 ? retyped(random, record) : emptied(random, record);

	// Swapping values inside an object keeps it an object.
	return isObject(value) ? value : record;
}

/** How many writes each property makes: the app's properties ran 50 for each record script. */
export const CASES = 50;

/**
 * Delivers CASES writes of `collection`, each one to three variants of `valid(random)` (and, every other time, a delete),
 * by one of `authors` at one of `rkeys`, and calls `check` with what HappyView kept of each version the script didn't
 * skip. Answers with how many it kept, so a property can't pass by keeping nothing. Fails when the script does.
 */
export async function property(
	seed: number,
	collection: string,
	valid: (random: () => number) => JsonObject,
	options: { authors: string[]; rkeys: string[] },
	check: (kept: Json, given: JsonObject) => void
): Promise<number> {
	const random = seeded(seed);
	let kept = 0;

	for (let n = 0; n < CASES; n += 1) {
		const did = pick(random, options.authors);
		const rkey = pick(random, options.rkeys);
		const versions = Array.from({ length: 1 + Math.floor(random() * 3) }, () => variant(random, valid(random)));

		for (const version of versions) {
			const delivery = await deliver(collection, did, rkey, version);

			if (delivery.outcome === 'skipped') continue;
			kept += 1;
			check(delivery.kept, { $type: collection, ...version });
		}

		if (random() < 0.5) expect(await deliver(collection, did, rkey, null)).toMatchObject({ kept: null });
	}

	return kept;
}

/** The JSON type of `value`, as a lexicon names it ('integer' for a safe whole number), or 'absent'. */
function jsonType(value: Json | undefined): string {
	if (value === undefined) return 'absent';

	if (value === null) return 'null';

	if (Array.isArray(value)) return 'array';

	if (isString(value)) return 'string';

	if (Number.isSafeInteger(value)) return 'integer';

	if (value === Number(value)) return 'number';

	return value === Boolean(value) ? 'boolean' : 'object';
}

/**
 * The fields of `kept` that aren't of the JSON type `types` gives them, absent ones aside. A field in `asWritten` may
 * also have the type it had in `given`, since the script keeps it as written.
 */
export function mistyped(
	kept: Json,
	given: JsonObject,
	types: { [field: string]: string },
	asWritten: string[] = []
): string[] {
	const fields = isObject(kept) ? kept : {};

	return Object.entries(types).flatMap(([field, type]) => {
		const actual = jsonType(fields[field]);
		const isKeptAsWritten = asWritten.includes(field) && actual === jsonType(given[field]);

		return actual === 'absent' || actual === type || isKeptAsWritten ? [] : [`${field}: ${actual}`];
	});
}
