import { isDeepStrictEqual } from 'node:util';
import { cidForLex } from '@atproto/lex-cbor';
import { type JsonObject, type JsonValue, jsonToLex } from '@atproto/lex-json';
import type { LexArray, LexObject, LexUserType } from '@atproto/lexicon';
import { isValidRecordKey } from '@atproto/syntax';
import * as fc from 'fast-check';
import { beforeAll, describe, expect, it } from 'vitest';
import { USERINPUT } from '#lib/bug-report.ts';
import { BSKY_PROFILE, CALENDAR_EVENT, CALENDAR_RSVP, COLLECTION, KEYTRACE_CLAIM, VERIFICATION } from '#lib/nsid.ts';
import { isValidRecord, lexicons, validateRecord } from '../atproto/lexicons';
import { FakeHappyView, type RecordEvent } from '../testing/happyview';
import { anyRecord, recordKey, validRecord } from '../testing/lexicon-arbitraries';
import { compareBytes } from '../../../../happyview/src/lib/checks.ts';
import { PROJECT as HAPPYVIEW_PROJECT, projectHandlers } from '../../../../scripts/lib/happyview-project.ts';
import { HappyViewClient } from './client';

// HappyView runs a record script on every record Jetstream brings, from any account, and stores the record whole when
// the script fails. These feed each one anything a repo could hold, from the accounts its gates let in and any other,
// then read back what it kept the way the app does.

const ROOT = 'did:plc:root';

const DJ = 'did:plc:dj';

/** The DJs the root lists, so a track all three play charts. */
const DJS = [DJ, 'did:plc:second', 'did:plc:third'];

/** The bug report space, in the root's repo here so the root's writes reach that gate's kept path. */
const SPACE = `at://${ROOT}/${USERINPUT.space}/3kspace`;

/** The first DJ's performer URI: their profile. */
const PERFORMER = `at://${DJ}/${COLLECTION.profile}/self`;

/** One of the root's calendar events, which the RSVP gate looks for. */
const EVENT = `at://${ROOT}/${CALENDAR_EVENT}/e0`;

/** The calendar event a show announces: its author's under the show's own record key, filled in as it's written. */
const OWN_EVENT = `at://{did}/${CALENDAR_EVENT}/{rkey}`;

/** Where the queries search, and the coordinates a show's place needs, which its lexicon doesn't require. */
const BERLIN = { latE6: 52_520_000, lngE6: 13_405_000 };

/** Every collection HappyView runs a record script for. */
const RECORD_SCRIPTS = projectHandlers(HAPPYVIEW_PROJECT).collections;

/** The collections whose script keeps a record as written or not at all (the README's HappyView section says which). */
const KEPT_AS_WRITTEN = new Set<string>([
	COLLECTION.profile,
	COLLECTION.listing,
	COLLECTION.listingProfile,
	COLLECTION.djProfile,
	COLLECTION.locallibrarySettings,
	COLLECTION.locallibraryKeybinds,
	COLLECTION.epk,
	`${COLLECTION.performer}.formerly`,
	`${COLLECTION.performer}.unclaimed`,
	CALENDAR_EVENT,
	VERIFICATION,
	BSKY_PROFILE,
	KEYTRACE_CLAIM,
	USERINPUT.space
]);

/** The fields the other scripts keep as written when they keep them at all, which the same places say. */
const FIELDS_AS_WRITTEN = new Map<string, string[]>([
	[COLLECTION.djSet, ['tracks', 'playedWith', 'playedAs', 'links', 'recording', 'sources', 'location']],
	[COLLECTION.djRecording, ['audioBlob']]
]);

/**
 * Runs of each script on its longest records. A set of 500 tracks takes seconds a run. About three valid sets in five
 * name an artist on some track, which a run needs to show what crediting them costs; directory.test.ts's own example
 * checks the longest set always.
 */
const LONGEST_RUNS = 3;

/**
 * Runs of each script on any records. Fifty took up to 6 s in CI (#834's coverage run, #835's full run) against a
 * local 0.5 s, past the 5 s timeout. Each CI run draws new records anyway.
 */
const RECORD_RUNS = 20;

/**
 * Why a script skipped a record (what it logs after `skipped <uri>: `) when it caught an error instead of choosing a
 * skip: one of JavaScript's own (reading a field of undefined, calling what isn't a function), one of HappyView's
 * modules refusing a call, or a script variable or record that should have been there.
 */
const CAUGHT_ERROR =
	/^Cannot |is not (a function|iterable|a constructor|defined)|^Invalid |^Maximum call stack|^(BAD_INPUT|FORBIDDEN): |^raw SQL |^params must|^unsupported parameter|^could not connect|^invalid TID|^timestamp out of range|is not set: |^no record$/;

/** Every event's CID: HappyView doesn't check them, and garbage records have none. */
const CID = (await cidForLex(jsonToLex({}))).toString();

/** `record` as Jetstream brings it from `did` at `rkey`: as JSON, so in plain objects, with OWN_EVENT filled in. */
const received = (record: JsonObject, did: string, rkey: string) =>
	// SAFETY: a JSON object comes back from a trip through JSON as one.
	JSON.parse(JSON.stringify(record).replaceAll('{did}', did).replaceAll('{rkey}', rkey)) as JsonObject;

const event = (did: string, collection: string, rkey: string, record: JsonObject | null): RecordEvent => ({
	did,
	collection,
	rkey,
	cid: CID,
	record: record && received(record, did, rkey)
});

// A JSON object's values can read as undefined, so these take that too.
type Value = JsonValue | undefined;

type JsonType = 'undefined' | 'null' | 'array' | 'string' | 'number' | 'boolean' | 'object';

/**
 * `value`'s type, as JSON names it. Object.prototype.toString reads it without calling a `toString` key of the
 * value's own, which a record can have.
 */
function jsonType(value: Value): JsonType {
	if (value === null) return 'null';

	if (Array.isArray(value)) return 'array';

	// SAFETY: what's left is undefined, a string, number, boolean or object, tagged as such.
	return Object.prototype.toString.call(value).slice('[object '.length, -1).toLowerCase() as JsonType;
}

const isJsonObject = (value: Value): value is JsonObject => jsonType(value) === 'object';

const isText = (value: Value): value is string => jsonType(value) === 'string';

/**
 * What the root lists for each DJ: them, with a profile, and a root press kit of theirs that reads their follows, which
 * the show, calendar event, press kit, follow, Bluesky and support gates and queries look for.
 */
const LISTED = DJS.flatMap((dj, i) => {
	const createdAt = '2026-01-01T00:00:00.000Z';

	const profile = validateRecord(COLLECTION.profile, {
		basics: { name: `D${i}` },
		performer: { genres: ['techno'] },
		createdAt,
		updatedAt: createdAt
	});

	const epk = validateRecord(COLLECTION.epk, {
		performer: `at://${dj}/${COLLECTION.profile}/self`,
		title: 'Clubs',
		access: { bookedWith: 'auto', following: 'auto', promoters: 'review', anyone: 'review' },
		createdAt
	});

	return [
		{ did: dj, collection: COLLECTION.profile, rkey: 'self', record: profile },
		{ did: ROOT, collection: COLLECTION.listingProfile, rkey: dj, record: { subject: dj, createdAt } },
		{ did: ROOT, collection: COLLECTION.epk, rkey: `k${i}`, record: epk }
	];
}).map((write) => ({ ...write, cid: CID, record: received(write.record, write.did, write.rkey) }));

const happyView = () => new FakeHappyView(ROOT, { userinputSpace: SPACE });

/** `hv` with LISTED alone, for a property's next run, which costs much less than a new HappyView. */
async function start(hv: FakeHappyView): Promise<void> {
	await hv.reset();
	await hv.seed(LISTED);
}

/** The app's HappyView client over `hv`, which fails on an error answer or one the query's lexicon doesn't allow. */
const client = (hv: FakeHappyView) => new HappyViewClient({ url: 'http://happyview.test', fetch: hv.fetch });

/** What went wrong in record script runs since `hv` last started: failed runs, and errors a script caught. */
const errorsIn = (hv: FakeHappyView) => [
	...hv.failures,
	...hv.logs.filter((line) => CAUGHT_ERROR.test(line.replace(/^skipped \S+: /, '')))
];

// LISTED through their scripts once, since `start` stores them without. The first queries and what every script shares
// load here too, not in whichever property comes first.
beforeAll(async () => {
	const hv = happyView();

	for (const written of LISTED) await hv.ingest(written);

	const uris = LISTED.map(({ did, collection, rkey }) => `at://${did}/${collection}/${rkey}`);
	const { records } = await client(hv).query('getRecords', { uris });
	const kept = records.map(({ value }) => value);
	const given = LISTED.map(({ record }) => record);

	if (errorsIn(hv).length > 0 || !isDeepStrictEqual(kept, given))
		throw new Error(`of ${uris.join(', ')} these were kept: ${JSON.stringify(records)}`, { cause: errorsIn(hv) });
});

/** Another DJ or anyone, beside the root and the first DJ, which every write is also tried as. */
const someone = fc.oneof(fc.constantFrom(...DJS.slice(1)), fc.stringMatching(/^did:plc:[a-z2-7]{24}$/));

/**
 * `value` aimed at what the record scripts look for, which generated records rarely hit: a set's date as a day, a URI
 * in `performer` or `subject` (a show's or a press kit's, a follow's) as the first DJ's profile, an RSVP's subject as
 * the root's calendar event, a show's event as its author's under the same key, and a show's place with coordinates.
 */
function aim(key: string, value: Value): Value {
	if (key === 'date') return '2026-05-01';

	if (key === 'subject' && isJsonObject(value) && isText(value.uri)) return { ...value, uri: EVENT };

	if (key === 'event' && isJsonObject(value) && isText(value.uri)) return { ...value, uri: OWN_EVENT };

	if (key === 'location' && isJsonObject(value) && isText(value.city)) return { ...BERLIN, ...value };

	const isUri = isText(value) && value.startsWith('at://');

	return isUri && (key === 'performer' || key === 'subject') ? PERFORMER : value;
}

/** `record` with each of its values aimed. */
const aimedAt = (record: JsonObject): JsonObject =>
	Object.fromEntries(Object.entries(record).map(([key, item]) => [key, aim(key, item)]));

type Def = LexUserType | LexObject['properties'][string] | LexArray['items'];

/**
 * `value` with every array its lexicon `def` caps (nested ones too) filled to that cap with copies of its biggest item
 * (by its JSON's length), to measure the most work a record script can be given.
 */
function fullest(def: Def, value: Value): Value {
	if (def.type === 'ref') return fullest(lexicons.getDefOrThrow(def.ref), value);

	if (def.type === 'record') return fullest(def.record, value);

	if (def.type === 'array' && Array.isArray(value) && value.length) {
		// An array's items are never undefined, so neither is what fullest() makes of them.
		const items = value.map((item) => fullest(def.items, item) ?? null);
		const size = (item: JsonValue) => JSON.stringify(item).length;
		const biggest = items.reduce((most, item) => (size(item) > size(most) ? item : most));

		return Array.from({ length: def.maxLength ?? items.length }, () => biggest);
	}

	if (def.type !== 'object' || !isJsonObject(value)) return value;
	const { properties } = def;

	return Object.fromEntries(
		Object.entries(value).map(([key, item]) => [key, key in properties ? fullest(properties[key], item) : item])
	);
}

/** Whether `value` has the JSON type `def` gives it, what's inside it aside. */
function hasType(def: Def, value: Value): boolean {
	switch (def.type) {
		case 'ref':
			return hasType(lexicons.getDefOrThrow(def.ref), value);
		case 'string':
			return isText(value);
		case 'integer':
			return Number.isSafeInteger(value);
		case 'boolean':
			return jsonType(value) === 'boolean';
		case 'array':
			return Array.isArray(value);
		default:
			// Objects, blobs, unions, unknowns and records are all JSON objects.
			return jsonType(value) === 'object';
	}
}

/** Values of each JSON type, to put where a record has a value of another. */
const RETYPED: JsonValue[] = [null, true, 7, 'x', [], {}];

/** The path to every value inside `value`, `$type`s left out, as keys and indexes. */
function paths(value: Value): (string | number)[][] {
	if (!isJsonObject(value) && !Array.isArray(value)) return [];

	return Object.entries(value).flatMap(([key, item]) => {
		const at = Array.isArray(value) ? Number(key) : key;

		return key === '$type' ? [] : [[at], ...paths(item).map((path) => [at, ...path])];
	});
}

/** What's at `path` inside `value`. */
const valueAt = (value: Value, path: (string | number)[]): Value =>
	path.reduce<Value>(
		(current, at) => (Array.isArray(current) ? current[Number(at)] : isJsonObject(current) ? current[at] : undefined),
		value
	);

/** `value` with what's at `path` replaced by `item`. */
function replaced(value: JsonValue, [at, ...rest]: (string | number)[], item: JsonValue): JsonValue {
	const inner = (current: JsonValue) => (rest.length ? replaced(current, rest, item) : item);

	if (Array.isArray(value)) return value.map((current, i) => (i === at ? inner(current) : current));

	// An earlier swap can have replaced what the path led into.
	if (!isJsonObject(value)) return value;

	return { ...value, [at]: inner(value[at] ?? null) };
}

/** How often a value is swapped when `retyped` swaps each by chance: one in this many. */
const SWAP_ODDS = 8;

/**
 * `record` with values in it swapped for values of any JSON type, which the scripts' type checks are for: one value,
 * so the rest gets past the checks before it (a top-level one as often as one anywhere, since the scripts read those
 * most), or each by chance, so a record often has a few at once.
 */
const retyped = (record: JsonObject): fc.Arbitrary<JsonObject> => {
	const found = paths(record);

	if (!found.length) return fc.constant(record);

	const swapped = (swaps: (JsonValue | undefined)[]) => {
		let value: JsonValue = record;

		for (const [i, item] of swaps.entries()) if (item !== undefined) value = replaced(value, found[i], item);

		// SAFETY: replacing values inside an object keeps it an object.
		return value as JsonObject;
	};

	const topLevel = found.flatMap((path, i) => (path.length === 1 ? [i] : []));

	const one = fc
		.tuple(fc.oneof(fc.constantFrom(...topLevel), fc.nat(found.length - 1)), fc.constantFrom(...RETYPED))
		.map(([at, item]) => swapped(found.map((_, i) => (i === at ? item : undefined))));

	const swap = fc.oneof(
		{ arbitrary: fc.constant(undefined), weight: SWAP_ODDS - 1 },
		{ arbitrary: fc.constantFrom(...RETYPED), weight: 1 }
	);

	return fc.oneof(one, fc.array(swap, { minLength: found.length, maxLength: found.length }).map(swapped));
};

/**
 * `record` with one list in it swapped for `{}` or one object for `[]`, a top-level one as often as one anywhere. The
 * scripts take an empty object for an empty list (happyview/src/lib/records.ts), so a script that checks a list by its
 * items keeps either.
 */
const emptied = (record: JsonObject): fc.Arbitrary<JsonObject> => {
	const swaps = paths(record).flatMap((path) => {
		const value = valueAt(record, path);
		const empty: JsonValue[] = Array.isArray(value) ? [{}] : isJsonObject(value) ? [[]] : [];

		return empty.map((item) => ({ path, item }));
	});

	if (!swaps.length) return fc.constant(record);

	// A list or object anywhere is inside a top-level one, or is one, so there's always a top-level swap.
	const topLevel = swaps.filter(({ path }) => path.length === 1);

	// SAFETY: replacing a value inside an object keeps it an object.
	return fc
		.oneof(fc.constantFrom(...topLevel), fc.constantFrom(...swaps))
		.map(({ path, item }) => replaced(record, path, item) as JsonObject);
};

/**
 * Anything a repo could hold under `collection`: as is, aimed at what the scripts look for, or aimed and with values
 * of the wrong type or an empty list or object of the other kind. One in four is valid and aimed, which is what a
 * script like the show one keeps, and which the rest rarely are.
 */
const record = (collection: string) =>
	fc.oneof(
		{ arbitrary: validRecord(collection).map(aimedAt), weight: 1 },
		{
			arbitrary: anyRecord(collection).chain((value) => {
				const aimed = aimedAt(value);

				return fc.oneof(fc.constantFrom(value, aimed), retyped(aimed), emptied(aimed));
			}),
			weight: 3
		}
	);

/** Valid records, aimed, with their arrays at their longest: the most work a script can be given. */
const longest = (collection: string) =>
	// SAFETY: filling arrays keeps an object an object.
	validRecord(collection).map((value) => fullest(lexicons.getDefOrThrow(collection), aimedAt(value)) as JsonObject);

/**
 * One of `accounts`' writes to one record of `collection`: one to three of `records`, maybe then a delete, at any key
 * the lexicon allows or one a gate looks for (`self`, the bug report space's, or, most often, the DID a DJ listing
 * names).
 */
const writes = (collection: string, accounts = someone, records = record(collection)) =>
	fc
		.record({
			did: accounts,
			versions: fc.array(records, { minLength: 1, maxLength: 3 }),
			deleted: fc.boolean()
		})
		.chain(({ did, versions, deleted }) => {
			const subject = versions[0]?.subject ?? null;
			const keys = [recordKey(collection), fc.constantFrom('self', SPACE.split('/').at(-1) ?? '')];

			if (isText(subject) && isValidRecordKey(subject)) keys.push(fc.constant(subject), fc.constant(subject));

			return fc.oneof(...keys).map((rkey) => ({ did, rkey, versions, deleted }));
		});

type Write = { did: string; rkey: string; versions: JsonObject[]; deleted: boolean };

type Check = (stored: JsonObject, given: JsonObject) => void;

/**
 * Runs `write` on `hv`, from LISTED alone, as the root, the first DJ and the write's own account, failing on any
 * error, and calls `check` with each record a version changed and that version.
 */
async function run(hv: FakeHappyView, collection: string, write: Write, check: Check): Promise<void> {
	const { did: other, rkey, versions, deleted } = write;

	await start(hv);
	const authors = [ROOT, DJ, other];
	const uris = authors.map((author) => `at://${author}/${collection}/${rkey}`);
	const read = async () => (await client(hv).query('getRecords', { uris })).records;
	// start() already stored some, like the DJs' profiles, which no version changed yet.
	let before = new Map((await read()).map(({ uri, value }) => [uri, value]));

	for (const version of [...versions, ...(deleted ? [null] : [])]) {
		for (const author of authors) {
			await hv.ingest(event(author, collection, rkey, version));
			expect(errorsIn(hv)).toEqual([]);
		}

		const stored = new Map((await read()).map(({ uri, value }) => [uri, value]));
		// A script that skips an update leaves the version before it in place.
		const changed = [...stored].filter(([uri, value]) => !isDeepStrictEqual(value, before.get(uri)));
		before = stored;

		if (!version) continue;

		for (const [uri, value] of changed) {
			const [author, , key] = uri.slice('at://'.length).split('/');

			check(value, received(version, author, key));
		}
	}
}

/** Runs each of `writes(collection)` (of `values`) the way `run` does. */
const ingested = (collection: string, check: Check, values = record(collection)) => {
	const hv = happyView();

	return fc.asyncProperty(writes(collection, someone, values), (write) => run(hv, collection, write, check));
};

/** The draws searched for a write a property counts, from a seed of their own, so every test run finds the same one. */
const SEARCH = { numRuns: 50, seed: 1341 };

/**
 * Runs `writes(collection)` the search draws through the property's `check` until `counted` says one gave it a record
 * to count, before the property's own draws, so the counts below can't come to nothing by chance. A property's own 20
 * draws kept nothing about once in a thousand for listing.profile and app.userinput.space, whose gates keep a record
 * only at one key. The search finds the same write every time, so a gate that keeps nothing fails the counts.
 */
async function countFirst(collection: string, check: Check, counted: () => boolean): Promise<void> {
	const hv = happyView();

	for (const write of await fc.sample(writes(collection), SEARCH)) {
		await run(hv, collection, write, check);

		if (counted()) return;
	}
}

// How often a gate let a record in, and how often what a script kept of a valid record was checked, are counted so a
// property can't pass by keeping nothing.

describe.each(RECORD_SCRIPTS.filter((collection) => KEPT_AS_WRITTEN.has(collection)))(
	'%s record script',
	(collection) => {
		it('never fails, and keeps records as written', async () => {
			let kept = 0;

			const check: Check = (stored, given) => {
				kept += 1;
				expect(stored).toEqual(given);
			};

			await countFirst(collection, check, () => kept > 0);
			await fc.assert(ingested(collection, check), { numRuns: RECORD_RUNS });

			expect(kept, `records of ${collection} kept`).toBeGreaterThan(0);
		});
	}
);

describe.each(RECORD_SCRIPTS.filter((collection) => !KEPT_AS_WRITTEN.has(collection)))(
	'%s record script',
	(collection) => {
		const { properties } = lexicons.getDefOrThrow(collection, ['record']).record;
		const fieldsAsWritten = FIELDS_AS_WRITTEN.get(collection) ?? [];

		it('never fails, and keeps each field its type and a valid record valid', async () => {
			let kept = 0;
			let checked = 0;

			const check: Check = (stored, given) => {
				kept += 1;

				const wrong = Object.entries(stored).filter(([key, item]) => {
					const keptAsWritten = fieldsAsWritten.includes(key) && isDeepStrictEqual(item, given[key]);

					return key in properties && !hasType(properties[key], item) && !keptAsWritten;
				});

				expect(wrong, JSON.stringify(stored)).toEqual([]);

				if (!isValidRecord(collection, given)) return;
				checked += 1;
				expect(() => validateRecord(collection, stored), JSON.stringify(stored)).not.toThrow();
			};

			await countFirst(collection, check, () => checked > 0);
			await fc.assert(ingested(collection, check), { numRuns: RECORD_RUNS });

			expect(kept, `records of ${collection} kept`).toBeGreaterThan(0);
			expect(checked, `valid records of ${collection} checked`).toBeGreaterThan(0);
		});
	}
);

/** The draws a full record is picked from, from a seed of their own, so every test run swaps the same values. */
const FULL = { numRuns: 100, seed: 1489 };

/** The paths to `value`'s fields and the fields inside those, which is as deep as the scripts' type checks read. */
const shallowPaths = (value: Value) => paths(value).filter((path) => path.length <= 2);

/** The key a full record is written at: the one its subject names, if any, as the gates look there. */
const keyFor = (full: JsonObject) => (isText(full.subject) && isValidRecordKey(full.subject) ? full.subject : 'self');

/** Writes `full` to `hv` as the root and the first DJ, over nothing; answers whether either kept it. */
async function keeps(hv: FakeHappyView, collection: string, full: JsonObject): Promise<boolean> {
	const rkey = keyFor(full);

	for (const author of [ROOT, DJ]) {
		await hv.ingest(event(author, collection, rkey, null));
		await hv.ingest(event(author, collection, rkey, full));
	}

	const uris = [ROOT, DJ].map((author) => `at://${author}/${collection}/${rkey}`);

	return (await client(hv).query('getRecords', { uris })).records.length > 0;
}

/**
 * Of FULL's valid, aimed records of `collection`, the one with the most fields two levels down (its optional ones too)
 * that the script keeps, of the ten with the most; the one with the most when it keeps none of them.
 */
async function fullRecord(hv: FakeHappyView, collection: string): Promise<JsonObject> {
	const draws = (await fc.sample(validRecord(collection).map(aimedAt), FULL)).sort(
		(a, b) => shallowPaths(b).length - shallowPaths(a).length
	);

	for (const draw of draws.slice(0, 10)) if (await keeps(hv, collection, draw)) return draw;

	return draws[0];
}

/**
 * Why a script skips a full record with one value of the wrong type, for checks that come late in a script, which the
 * properties' random swaps reach only in some runs. A swap past the checks before it reaches each.
 */
const SKIPPED_FOR = new Map<string, string[]>([
	[COLLECTION.listing, ['bad managers']],
	[`${COLLECTION.performer}.unclaimed`, ['bad claimedBy', 'bad createdAt', 'bad updatedAt']],
	[COLLECTION.profile, ['bad alias', 'bad bio or pronouns', 'bad location', 'bad links', 'bad performer', 'bad mixes']]
]);

describe.each(RECORD_SCRIPTS)('%s record script', (collection) => {
	it('never fails on a full record with any one value of the wrong type', async () => {
		const hv = happyView();
		await start(hv);
		const full = await fullRecord(hv, collection);
		const rkey = keyFor(full);

		for (const path of shallowPaths(full)) {
			const wrong = jsonType(valueAt(full, path)) === 'number' ? 'x' : 7;
			// SAFETY: replacing a value inside an object keeps it an object.
			const swapped = replaced(full, path, wrong) as JsonObject;

			for (const author of [ROOT, DJ]) await hv.ingest(event(author, collection, rkey, swapped));
		}

		const reasons = hv.logs.flatMap((line) => /^skipped \S+: (.*)$/.exec(line)?.[1] ?? []);

		expect(errorsIn(hv)).toEqual([]);
		expect(reasons).toEqual(expect.arrayContaining(SKIPPED_FOR.get(collection) ?? []));
	});
});

describe(`${COLLECTION.show} record script`, () => {
	// The script keeps no times, so it has no leap-day rule of its own: the queries read a show's start from its calendar
	// event, and directory.test.ts lists shows on February 29 of leap years there and none on 2100-02-29.
	it('keeps only the sidecar of a show that still copies its event, February 29 start and all', async () => {
		const createdAt = '2026-10-01T00:00:00.000Z';

		const show = {
			performer: PERFORMER,
			event: { uri: OWN_EVENT, cid: CID },
			name: 'Tidal Hours',
			startsAt: '2028-02-29T20:00:00Z',
			location: { city: 'Berlin', country: 'DE', ...BERLIN },
			createdAt
		};

		const kept: JsonObject[] = [];

		await run(
			happyView(),
			COLLECTION.show,
			{ did: DJS[1], rkey: '3kshow', versions: [show], deleted: false },
			(stored) => kept.push(stored)
		);

		expect(kept).toEqual([
			{ performer: PERFORMER, event: { uri: `at://${DJ}/${CALENDAR_EVENT}/3kshow`, cid: CID }, createdAt }
		]);
	});
});

describe(`${COLLECTION.follow} record script`, () => {
	it('skips a follow whose subject is not an at:// URI', async () => {
		const follow = { subject: 'x', createdAt: '2026-10-01T00:00:00.000Z' };
		const kept: JsonObject[] = [];

		await run(
			happyView(),
			COLLECTION.follow,
			{ did: DJS[1], rkey: '3kfollow', versions: [follow], deleted: false },
			(stored) => kept.push(stored)
		);

		expect(kept).toEqual([]);
	});
});

// HappyView's own checks.test.ts runs under HappyView, outside Vitest's coverage, which reaches checks.ts only through
// the scripts and queries here; their random records rarely sort two names that differ past a surrogate pair.
describe('compareBytes', () => {
	it('sorts names that differ after a surrogate pair by code point', () => {
		expect(['🎧c', '🎧a', '🎧b'].sort(compareBytes)).toEqual(['🎧a', '🎧b', '🎧c']);
	});
});

// Node can't count QuickJS's instructions, so the limit on the longest records is HappyView's own tests' to hold (each
// record script's, which CI runs at 750,000).
describe.each(RECORD_SCRIPTS)('%s record script', (collection) => {
	it('never fails on the longest records its lexicon allows', { tags: ['large'] }, async () => {
		// What's kept is checked with the other records; this is about the work.
		const property = ingested(collection, () => {}, longest(collection));

		await expect(fc.assert(property, { numRuns: LONGEST_RUNS })).resolves.toBeUndefined();
	});
});

/**
 * The collections the directory queries read records of, besides getRecords and listRecords, which serve any record
 * whole (the record script properties read every one through getRecords).
 */
const QUERIED = [
	COLLECTION.djSet,
	COLLECTION.djProfile,
	COLLECTION.show,
	COLLECTION.follow,
	COLLECTION.epk,
	COLLECTION.profile,
	COLLECTION.listingProfile,
	CALENDAR_RSVP
];

/** The accounts whose records of `collection` the queries read: only the root's listings and DJ listings count. */
const readAccounts = (collection: string) =>
	collection === COLLECTION.listing || collection === COLLECTION.listingProfile
		? fc.constant(ROOT)
		: fc.constantFrom(ROOT, ...DJS);

/**
 * Writes to the collections the queries read, by the accounts they read them from, and to the root's listings, which a
 * follow of a party names. DJ listings come up three times as often, since every query reads them to find whose records
 * count. Each collection's writes are built once, since that walks its whole lexicon, and every batch is the same
 * length, so the property's time doesn't depend on the draw.
 */
const batch = fc.array(
	fc.oneof(
		...[...QUERIED, COLLECTION.listing, COLLECTION.listingProfile, COLLECTION.listingProfile].map((collection) =>
			writes(collection, readAccounts(collection)).map((write) => ({ collection, ...write }))
		)
	),
	{ minLength: 40, maxLength: 40 }
);

describe('directory queries', () => {
	it('answer with valid views of whatever the record scripts stored', async () => {
		const hv = happyView();
		const directory = client(hv);

		await fc.assert(
			fc.asyncProperty(batch, async (written) => {
				await start(hv);

				for (const { did, collection, rkey, versions, deleted } of written) {
					// Every DJ plays a DJ's sets, so their tracks chart.
					const players = collection === COLLECTION.djSet && DJS.includes(did) ? DJS : [did];

					for (const player of players)
						for (const version of [...versions, ...(deleted ? [null] : [])])
							await hv.ingest(event(player, collection, rkey, version));
				}

				expect(errorsIn(hv)).toEqual([]);
				const uris = [...new Set(written.map(({ did, collection, rkey }) => `at://${did}/${collection}/${rkey}`))];

				// Each also names a record HappyView doesn't have, so a list is never empty, which the lexicons refuse.
				const of = (collection: string) => {
					const found = uris.filter((uri) => uri.split('/')[3] === collection);

					return [`at://${DJ}/${collection}/missing`, ...found].slice(0, 25);
				};

				const actors = [...new Set([...DJS, ...written.map((write) => write.did)])].slice(0, 10);
				const near = { ...BERLIN, radiusKm: 2000 };

				await directory.query('getRecords', { uris: uris.slice(0, 25) });

				// Each account's records of a collection once, however many of the batch's writes they took.
				const lists = new Map(
					written.map(({ did, collection }) => [`${did} ${collection}`, { actor: did, collection }])
				);

				for (const params of lists.values()) await directory.query('listRecords', params);
				await directory.query('getSets', { uris: of(COLLECTION.djSet) });
				await directory.query('listSets', { actors });
				await directory.query('getShows', { uris: of(COLLECTION.show) });
				await directory.query('listShows');
				await directory.query('listShows', { performers: [PERFORMER] });
				await directory.query('listShows', near);

				for (const actor of actors) {
					await directory.query('listShows', { follower: actor });
					await directory.query('getFollowStatus', { subject: PERFORMER, actor });
					await directory.query('getRsvpStatus', { subject: EVENT, actor });
				}

				await directory.query('searchPerformers');
				await directory.query('searchPerformers', near);
				await directory.query('searchPerformers', { kinds: ['solo'], feeTiers: ['emerging'], q: 'a' });
				await directory.query('matchPerformers', near);
				await directory.query('getStats');
				await directory.query('getCharts');
				const { artists } = await directory.query('searchArtists');

				for (const { name, mbid } of artists.slice(0, 3))
					await directory.query('getArtist', mbid === undefined ? { name } : { mbid });
			}),
			// A run (40 writes and every query) takes about 130 ms under coverage on a laptop, and CI's full coverage run
			// is 5 to 12 times slower, where six runs went past the 5 s timeout. Each CI run draws new batches anyway.
			{ numRuns: 2 }
		);
	});
});
