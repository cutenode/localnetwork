import { COLLECTION } from '#lib/nsid.ts';
import { BACKFILL_FAILED, type HappyViewClient } from './client';

/** How long a sync waits for HappyView to finish re-reading each of the root's directory collections. */
const BACKFILL_WAIT_MS = 30_000;

/** The root's records the directory starts from: its DJ listings and its act, party and venue listings. */
const DIRECTORY_COLLECTIONS = [COLLECTION.listingProfile, COLLECTION.listing];

/**
 * Asks HappyView to re-read the root account's listings and waits for that, so the directory has them all when this
 * resolves. Returns the collections HappyView refused to re-read for one account, as the hosted instance refuses all of
 * them: it reads those from its network crawl instead. Its scripts and lexicons come from the deploy
 * (scripts/happyview-deploy.ts), never from this app. Safe to run on every boot.
 */
export async function syncHappyView(client: HappyViewClient, rootDid: string): Promise<string[]> {
	const unread: string[] = [];

	for (const collection of DIRECTORY_COLLECTIONS) {
		const jobs = await client.backfill(collection, [rootDid]);

		if (!jobs) {
			unread.push(collection);
			continue;
		}

		const status = await client.awaitBackfill(jobs[0], BACKFILL_WAIT_MS);

		if (BACKFILL_FAILED.has(status ?? ''))
			throw new Error(`HappyView's backfill of ${rootDid}'s ${collection} ${status}`);
	}

	return unread;
}
