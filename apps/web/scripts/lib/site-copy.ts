import type { DatabaseSync } from 'node:sqlite';
import { writtenAs } from '../../src/lib/server/atproto/spaces.ts';
import { jsonObject, type SpaceRecord } from './move-projects.ts';

/**
 * Every account's records in `space`, as the site's database has them. A database from before the site moved to the
 * current space URIs (024_space_uris) names the space in the alpha's form, so both are looked up.
 */
export const syncedRecords = (db: DatabaseSync, space: string): SpaceRecord[] =>
	writtenAs(space).flatMap((uri) =>
		db
			.prepare('SELECT repo_did, collection, rkey, cid, value FROM space_record WHERE space_uri = ?')
			.all(uri)
			.flatMap((row) => {
				const value = jsonObject.safeParse(JSON.parse(String(row.value))).data;

				return value
					? [
							{
								repo: String(row.repo_did),
								collection: String(row.collection),
								rkey: String(row.rkey),
								cid: String(row.cid),
								value
							}
						]
					: [];
			})
	);
