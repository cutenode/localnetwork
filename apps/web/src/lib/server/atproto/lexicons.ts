import type { Agent } from '@atproto/api';
import { isObject } from '@atproto/lex-data';
import type { JsonObject, JsonValue } from '@atproto/lex-json';
import {
	jsonToLex,
	type LexiconDoc,
	lexPermissionSet,
	type LexPermissionSet,
	Lexicons,
	parseLexiconDoc
} from '@atproto/lexicon';
import { LEXICON_FILES } from '#lexicon-files';
import { NS, PERMISSIONS } from '#lib/nsid.ts';

/** Every document in lexicons/, by NSID, so the order doesn't depend on which loader read them. */
const DOCS: LexiconDoc[] = LEXICON_FILES.map((file) => parseLexiconDoc(file)).toSorted((a, b) =>
	a.id.localeCompare(b.id)
);

/** Ours are every Local Network tool's, all of lexicons/computer/; the other folders are other authorities'. */
const isOurs = (doc: LexiconDoc) => doc.id.startsWith(`${NS}.`);

/** Every Local Network lexicon, for validation and publishing. */
export const LEXICON_DOCS = DOCS.filter(isOurs);

/**
 * The authority permissions.json gives the shared spaces under the root account. A network's root publishes the set
 * with its own DID in its place (`schemaRecord`), so one approved sign-in grants writes to that network's spaces and no
 * other's. A `.invalid` host never resolves, so a set published without the swap grants nothing.
 */
export const ROOT_AUTHORITY = 'did:web:root.invalid';

const PERMISSION_SET = lexPermissionSet.parse(LEXICON_DOCS.find((doc) => doc.id === PERMISSIONS)?.defs.main);

function pinRoot(set: LexPermissionSet, rootDid: string): LexPermissionSet {
	const pinned = set.permissions.map((permission) =>
		permission.authority === ROOT_AUTHORITY ? { ...permission, authority: rootDid } : permission
	);

	return { ...set, permissions: pinned };
}

/** The permission set as PDSes read it from `rootDid`'s repo to expand `include:computer.localnetwork.permissions`. */
export function permissionSetFor(rootDid: string): LexPermissionSet {
	return pinRoot(PERMISSION_SET, rootDid);
}

/** `doc` as the root `rootDid` publishes it: a permission set names that DID for ROOT_AUTHORITY. */
export function withRoot(doc: LexiconDoc, rootDid: string): LexiconDoc {
	const main = doc.defs.main;

	return main?.type === 'permission-set' ? { ...doc, defs: { ...doc.defs, main: pinRoot(main, rootDid) } } : doc;
}

/** `doc` as the com.atproto.lexicon.schema record the root `rootDid` publishes it as (`withRoot`). */
export function schemaRecord(doc: LexiconDoc, rootDid: string): JsonObject {
	return { $type: 'com.atproto.lexicon.schema', ...JSON.parse(JSON.stringify(withRoot(doc, rootDid))) };
}

/**
 * Other authorities' lexicons that ours reference, this app writes, or HappyView keeps for it (calendar events, RSVPs
 * and the locations they can hold, strongRef, Bluesky's verifications, profiles and follows and the label defs profiles
 * refer to, userinput.app's spaces and the bug reports posted to them, and the Atmosphere groups records the site reads:
 * a group's declaration, about, memberships, roles and space policy), installed from the network as
 * lexicons/network.json pins them. They're validated against, and HappyView tracks the ones it needs from the network;
 * we never publish them. @internal
 */
export const REFERENCED_DOCS = DOCS.filter((doc) => !isOurs(doc));

// Lexicons rewrites refs in place (`#claim` becomes `lex:…#claim`), so it gets a copy and the exported docs stay publishable.
export const lexicons = new Lexicons(structuredClone(DOCS));

/**
 * Publishes every lexicon in the agent's own repo, with the agent as the permission set's root (`schemaRecord`). The
 * dev network and the integration tests publish this way, each with its own root.
 * @internal
 */
export async function publishLexicons(agent: Agent): Promise<void> {
	for (const doc of LEXICON_DOCS)
		await agent.com.atproto.repo.putRecord({
			repo: agent.assertDid,
			collection: 'com.atproto.lexicon.schema',
			rkey: doc.id,
			record: schemaRecord(doc, agent.assertDid)
		});
}

export class RecordValidationError extends Error {
	constructor(
		readonly collection: string,
		message: string
	) {
		super(`Invalid ${collection} record: ${message}`);
		this.name = 'RecordValidationError';
	}
}

/**
 * atproto's suggested MAX_CBOR_NESTED_LEVELS (https://atproto.com/guides/data-validation). @atproto/lexicon sets no
 * limit, and its lex conversion recurses, so a deep enough record would overflow the stack instead of failing to fit.
 */
const MAX_LEVELS = 32;

export const TOO_DEEP = `nested deeper than ${MAX_LEVELS} levels`;

/**
 * Whether `record` is nested deeper than MAX_LEVELS, counting it as the first level, or as `startLevel` when it sits
 * inside a response. Walks with a stack, since a record that deep is what overflows recursion.
 */
export function isTooDeep(record: JsonValue | undefined, startLevel = 1): boolean {
	const stack: [JsonValue | undefined, number][] = [[record, startLevel]];

	for (let next = stack.pop(); next; next = stack.pop()) {
		const [value, level] = next;

		if (!isObject(value)) continue;

		if (level > MAX_LEVELS) return true;

		for (const item of Object.values(value)) stack.push([item, level + 1]);
	}

	return false;
}

/** Whether `value` holds a legacy `{ cid, mimeType }` blob ref anywhere. Recursive, so only for checked depths. */
function hasLegacyBlob(value: JsonValue | undefined): boolean {
	if (Array.isArray(value)) return value.some(hasLegacyBlob);

	if (!isObject(value)) return false;

	return ('cid' in value && 'mimeType' in value && !('$type' in value)) || Object.values(value).some(hasLegacyBlob);
}

/**
 * Validates a record against its lexicon before it is written anywhere, and
 * returns it (still in JSON form, e.g. `{ $link }` blob refs) with `$type` set.
 * Validation runs on the lex form so blob refs and CIDs are checked as such.
 * Legacy blob refs pass lexicon validation, but every record type here assumes
 * the typed `{ $type: 'blob', ref }` form, so they're rejected too, as are
 * records nested deeper than atproto suggests.
 */
export function validateRecord<T extends JsonObject>(collection: string, record: T): T & { $type: string } {
	const typed = { ...record, $type: collection };

	if (isTooDeep(typed)) throw new RecordValidationError(collection, TOO_DEEP);

	if (hasLegacyBlob(typed)) throw new RecordValidationError(collection, 'legacy blob refs are not supported');

	try {
		lexicons.assertValidRecord(collection, jsonToLex(typed));
	} catch (error) {
		throw new RecordValidationError(collection, error instanceof Error ? error.message : String(error));
	}

	return typed;
}

/**
 * Whether `record` is valid by `collection`'s lexicon, which `T` mirrors. validateRecord throws nothing but
 * RecordValidationError, so any throw means invalid.
 */
export function isValidRecord<T>(collection: string, record: JsonObject): record is JsonObject & T {
	try {
		validateRecord(collection, record);

		return true;
	} catch {
		return false;
	}
}
