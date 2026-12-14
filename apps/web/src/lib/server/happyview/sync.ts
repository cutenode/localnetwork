import { COLLECTION } from '#lib/nsid.ts';
import { BACKFILL_FAILED, type HappyViewClient } from './client';

/** How long a sync waits for HappyView to finish re-reading each of the root's directory collections. */
const BACKFILL_WAIT_MS = 30_000;

/** The root's records the directory starts from: its DJ listings and its act, party and venue listings. */
const DIRECTORY_COLLECTIONS = [COLLECTION.listingProfile, COLLECTION.listing];

/**
 * Asks HappyView to re-read the root account's listings and waits for that, so the directory has them all when this
 * resolves, except on the hosted instance, which re-reads none (BACKFILL_SKIPPED). Its scripts and lexicons come from the
 * deploy (scripts/happyview-deploy.ts), never from this app. Safe to run on every boot.
 */
export async function syncHappyView(client: HappyViewClient, rootDid: string): Promise<void> {
	for (const collection of DIRECTORY_COLLECTIONS) {
		const [job] = await client.backfill(collection, [rootDid]);
		const status = await client.awaitBackfill(job, BACKFILL_WAIT_MS);

		if (BACKFILL_FAILED.has(status ?? ''))
			throw new Error(`HappyView's backfill of ${rootDid}'s ${collection} ${status}`);
	}
}
