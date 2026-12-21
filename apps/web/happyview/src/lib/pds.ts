// Records the index lacks, read straight from their account's own PDS, so DJ stats, a calendar event, the bug report
// space or a plyr.fm track HappyView hasn't heard of yet still answers, without a backfill. Bluesky profiles aren't among them: the store
// holds every one, and the profile script keeps each as written. The read goes to the PDS with HTTP, never through
// HappyView's own com.atproto.repo.getRecord, which would index (and keep) everything it reads. Nothing read here is
// written back, and no record script runs on it: the app reads only the fields it uses. Any failure (a
// DID that isn't did:plc or did:web, no DID document or PDS, a document or PDS on a host the queries mustn't fetch
// (lib/fetchable.ts), an answer other than 200 with a JSON object) is a miss, as it is for a record the index lacks.
import db from 'happyview.db';
import http from 'happyview.http';
import type { recordView } from 'happyview:lexicons/computer.localnetwork.directory.defs';
import { isFetchable } from './fetchable';
import { type Fields, isArray, isObject, isString } from './records';

/**
 * The collections a read goes through to the PDS for. The queries are public, so they mustn't fetch whatever anyone
 * names. `fm.plyr.track` is the plyr.fm track a set or mix plays, and `software.release.*` a locallibrary plugin's
 * release its direct link names, which nothing here indexes.
 */
const READ_THROUGH = new Set([
	'community.lexicon.calendar.event',
	'app.userinput.space',
	'computer.localnetwork.dj.profile',
	'fm.plyr.track',
	'software.release.version',
	'software.release.manifest'
]);

/** `value` escaped for a URL's query string: everything but letters, digits and -._~ as %XX bytes. */
const escape = (value: string) =>
	encodeURIComponent(value).replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);

/** `url`'s JSON object (or array, which reads as one with nothing in it), or undefined. */
async function get(url: string): Promise<Fields | undefined> {
	try {
		const response = await http.get(url);

		if (response.status !== 200) return undefined;

		// SAFETY: HTTP hands over a body as text, or as the JSON it parsed from it.
		const answer = response.body as Json;
		const body: Json = isString(answer) ? JSON.parse(answer) : answer;

		return isObject(body) ? body : undefined;
	} catch {
		return undefined;
	}
}

/** The account's PDS, from its DID document's #atproto_pds service, or undefined. */
async function endpoint(did: string): Promise<string | undefined> {
	const host = /^did:web:([0-9A-Za-z.-]+)$/.exec(did)?.[1];

	const url = /^did:plc:[a-z2-7]+$/.test(did)
		? `https://plc.directory/${did}`
		: host && `https://${host}/.well-known/did.json`;

	const document = url && isFetchable(url) ? await get(url) : undefined;

	const services = document?.service;

	for (const service of isArray(services) ? services : []) {
		if (!isObject(service)) continue;

		const at = service.serviceEndpoint;

		const isPds =
			(service.id === '#atproto_pds' || service.id === `${did}#atproto_pds`) &&
			service.type === 'AtprotoPersonalDataServer';

		if (isPds && isString(at) && isFetchable(at)) return at.replace(/\/+$/, '');
	}

	return undefined;
}

/** A reader of PDS records for one request, which reads each DID's document once. */
function pdsReader() {
	const endpoints = new Map<string, Promise<string | undefined>>();

	return {
		/** The PDS's answer to com.atproto.repo.`method` from `did`'s repo with `params` (the repo added), or undefined. */
		async call(did: string, method: string, params: [string, string | number][]): Promise<Fields | undefined> {
			if (!endpoints.has(did)) endpoints.set(did, endpoint(did));

			const at = await endpoints.get(did);

			if (!at) return undefined;

			const search = [`repo=${escape(did)}`, ...params.map(([name, value]) => `${name}=${escape(String(value))}`)];

			return get(`${at}/xrpc/com.atproto.repo.${method}?${search.join('&')}`);
		}
	};
}

/** A record a PDS answers with (`{ uri, cid, value }`) as a recordView, or undefined when it isn't one. */
function view(record: Json | undefined): recordView | undefined {
	if (!isObject(record)) return undefined;

	const { uri, cid, value } = record;

	return isString(uri) && isString(cid) && isObject(value) ? { uri, cid, value } : undefined;
}

/**
 * The records at `uris` as recordViews by URI: the index's, then, for a URI it lacks whose collection the reads go
 * through for, its account's PDS's. A URI found nowhere is left out.
 */
export async function fetchThrough(uris: readonly string[]): Promise<Map<string, recordView>> {
	const wanted = [...new Set(uris)];
	const stored = await Promise.all(wanted.map((uri) => db.get(uri)));
	const found = new Map<string, recordView>();
	const reader = pdsReader();

	for (const [index, uri] of wanted.entries()) {
		const envelope = stored[index];

		// A record HappyView wrote itself has no CID until the network echoes it, which raw SQL reads as an empty one.
		if (envelope) {
			found.set(uri, { uri, cid: envelope.cid ?? '', value: envelope.record });
			continue;
		}

		const [, did, collection, rkey] = /^at:\/\/(did:[^/]+)\/([^/]+)\/([0-9A-Za-z.\-_:~]+)$/.exec(uri) ?? [];

		if (!did || !READ_THROUGH.has(collection)) continue;

		const record = view(
			await reader.call(did, 'getRecord', [
				['collection', collection],
				['rkey', rkey]
			])
		);

		if (record?.uri === uri) found.set(uri, record);
	}

	return found;
}

/** The records of `listed`, but for any its PDS lists under another account's or collection's URI. */
const own = (listed: Json[], did: string, collection: string) =>
	listed
		.flatMap((record) => view(record) ?? [])
		.filter((record) => record.uri.startsWith(`at://${did}/${collection}/`));

/**
 * `did`'s records of `collection` as its PDS lists them now, last record key first, its first 100. Never the index's, and
 * fails when the PDS doesn't answer, for a decision a stale or missing answer would get wrong. `collection` is never a
 * caller's.
 */
export async function listLive(did: string, collection: string): Promise<recordView[]> {
	const page = await pdsReader().call(did, 'listRecords', [
		['collection', collection],
		['limit', 100],
		['reverse', 'false']
	]);

	const listed = page?.records;

	if (!isArray(listed)) throw new Error(`could not list ${collection} at the account's PDS`);

	return own(listed, did, collection);
}

/**
 * `did`'s records of `collection` from its PDS, as listRecords pages the index: last record key first, at most `limit`,
 * after `cursor` (the last record key of the page before), with the cursor for the next page when there is one.
 * Undefined when the reads don't go through for the collection or the PDS doesn't answer. A PDS lists newest first
 * unless asked to reverse, and its cursor is the last record key it listed.
 */
export async function listThrough(
	did: string,
	collection: string,
	limit: number,
	cursor: string | undefined
): Promise<{ records: recordView[]; cursor?: string } | undefined> {
	if (!did.startsWith('did:') || !READ_THROUGH.has(collection)) return undefined;

	// One record more than the page shows whether there's another, short of the 100 a PDS lists at most.
	const params: [string, string | number][] = [
		['collection', collection],
		['limit', Math.min(limit + 1, 100)],
		['reverse', 'false']
	];

	if (cursor) params.push(['cursor', cursor]);

	const page = await pdsReader().call(did, 'listRecords', params);

	const listed = page?.records;

	if (!isArray(listed)) return undefined;

	// Only the account's own records of the collection: a PDS can list anything, and the public query would pass on a
	// record it lists under the root's or another account's URI as that account's.
	const out = own(listed, did, collection);

	// A full page from the PDS means there may be more, however many of its records were left out.
	const more = out.length > limit || (listed.length === 100 && page?.cursor != null);
	const records = out.slice(0, limit);

	return { records, cursor: more ? records.at(-1)?.uri.split('/').at(-1) : undefined };
}
