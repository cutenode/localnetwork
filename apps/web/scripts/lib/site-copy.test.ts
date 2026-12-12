import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { sharedSpace, writtenAs } from '../../src/lib/server/atproto/spaces.ts';
import { syncedRecords } from './site-copy.ts';

const SPACE = sharedSpace('did:plc:root', 'performer', '3kspace');

let db: DatabaseSync;

const put = (space: string, rkey: string, value = '{"name":"Neon"}') =>
	db
		.prepare('INSERT INTO space_record VALUES (?, ?, ?, ?, ?, ?)')
		.run(space, 'did:plc:dj', 'a.b.c', rkey, 'bafy', value);

beforeEach(() => {
	db = new DatabaseSync(':memory:');
	db.exec('CREATE TABLE space_record (space_uri, repo_did, collection, rkey, cid, value)');
});

afterEach(() => db.close());

it.each(['now', 'in the alpha'])('finds the records of a space named as URIs are written %s', (when) => {
	put(writtenAs(SPACE)[when === 'now' ? 0 : 1], '3k');
	put(sharedSpace('did:plc:root', 'performer', '3kother'), '3k');

	expect(syncedRecords(db, SPACE)).toEqual([
		{ repo: 'did:plc:dj', collection: 'a.b.c', rkey: '3k', cid: 'bafy', value: { name: 'Neon' } }
	]);
});

it("leaves out a value that isn't an object", () => {
	put(SPACE, '3k', '[]');

	expect(syncedRecords(db, SPACE)).toEqual([]);
});
