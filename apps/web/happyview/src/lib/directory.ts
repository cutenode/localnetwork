// Shared by the directory's query scripts: their params, the SQL they build, and the root's projects and the sets of
// the accounts that manage them.
//
// HappyView reads the records from its record store, which is Postgres, keeps each record as JSON text (so SQL reads it
// through record::jsonb), and answers within its time limit only when a query names the accounts it reads: one that
// narrows by collection alone, or by uri, which the store computes from did, collection and rkey when it's read, reads
// every record. So every query here starts from the root's own records, or from accounts those name. Text is compared
// and sorted COLLATE "C", byte by byte, and lowered that way too (Postgres's lower() would also lower non-ASCII letters,
// which the scripts' asciiLower doesn't). A query that fits happyview.db goes through it instead, since that also runs
// under `hpy happyview test`.
import db, { type RecordEnvelope } from 'happyview.db';
import type { projectView } from 'happyview:lexicons/computer.localnetwork.directory.defs';
import type { Record as ProjectRecord } from 'happyview:lexicons/computer.localnetwork.project';

export const PROJECT = 'computer.localnetwork.project';

export const FOLLOW = 'computer.localnetwork.follow';

/** One of the root's projects as the queries answer with it. */
export type ProjectView = Omit<projectView, 'record'> & { record: ProjectRecord };

// Params ----------------------------------------------------------------------------------------------------------

// HappyView checks each param against the lexicon before a script sees it: an array param is a list even when it's
// given once, and no longer than its maxLength, an integer an integer, and a missing one with a default the default.

/** A string param, or undefined when it's missing or empty. */
export function text(value: string | undefined): string | undefined {
	return value || undefined;
}

/** An at:// URI's DID, collection and record key, or undefined without all three. */
export function uriParts(uri: string): [did: string, collection: string, rkey: string] | undefined {
	const parts = /^at:\/\/([^/]+)\/([^/]+)\/([^/]+)$/.exec(uri);

	return parts ? [parts[1], parts[2], parts[3]] : undefined;
}

// Projects --------------------------------------------------------------------------------------------------------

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
