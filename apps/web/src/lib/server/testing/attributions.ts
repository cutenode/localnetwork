import { COLLECTION } from '#lib/nsid.ts';
import { isValidRecord } from '../atproto/lexicons';
import { listAllSpaceRecords } from '../atproto/repo-client';
import type { Core } from '../core';
import type { AttributionWrite } from '../services/attributions';

/** An attribution as the root stored it: the identity it's for, and the write it says was done. */
type StoredAttribution = { identity: string; entry: AttributionWrite };

/**
 * The attributions the root wrote into `space`, oldest first: their keys are TIDs, which the root takes in the order it
 * writes them. Fails on a record that doesn't read as one.
 */
export async function attributionsIn(core: Pick<Core, 'root'>, space: string): Promise<StoredAttribution[]> {
	const root = await core.root();
	const records = await listAllSpaceRecords(root, { space, repo: root.did, collection: COLLECTION.attribution });

	return records
		.toSorted((a, b) => a.rkey.localeCompare(b.rkey))
		.map(({ rkey, value }) => {
			if (
				!isValidRecord<{ identity: string; entry: AttributionWrite & { $type: string } }>(COLLECTION.attribution, value)
			)
				throw new Error(`attribution ${rkey} doesn't read`);

			const { $type: _type, ...entry } = value.entry;

			return { identity: value.identity, entry };
		});
}
