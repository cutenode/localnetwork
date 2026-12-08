// What the query scripts' tests share: the root's projects to query, cleared after each test since the store lasts the
// whole file, and the URIs an answer lists.
import { deliver, type JsonObject, projectRecord, ROOT } from './record-testing';
import { isObject } from './records';

const PROJECT = 'computer.localnetwork.project';

const published = new Set<string>();

/**
 * Delivers one of the root's projects at `rkey`, with `profile` and `fields` over a valid one, the way Jetstream would;
 * resolves to its URI.
 */
export async function publish(rkey: string, profile: JsonObject = {}, fields: JsonObject = {}): Promise<string> {
	published.add(rkey);

	return (await deliver(PROJECT, ROOT, rkey, projectRecord(profile, fields))).uri;
}

/** Deletes the projects the test published, for afterEach. */
export async function removeProjects() {
	for (const rkey of published) await deliver(PROJECT, ROOT, rkey, null);
	published.clear();
}

/** The `uri` of each item in the list an answer holds at `key`. */
export function urisIn(body: Json, key: string): Json[] {
	const items = isObject(body) ? body[key] : null;

	return Array.isArray(items) ? items.map((item) => (isObject(item) ? item.uri : null)) : [];
}
