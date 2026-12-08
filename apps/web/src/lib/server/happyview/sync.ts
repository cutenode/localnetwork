import { COLLECTION } from '#lib/nsid.ts';
import { BACKFILL_FAILED, type HappyViewClient } from './client';

/** How long a sync waits for HappyView to finish re-reading the root's projects. */
const BACKFILL_WAIT_MS = 30_000;

/**
 * Asks HappyView to re-read the root account's projects and waits for that, so the directory has them all when this
 * resolves, except on the hosted instance, which re-reads none (BACKFILL_SKIPPED). Its scripts and lexicons come from the
 * deploy (scripts/happyview-deploy.ts), never from this app. Safe to run on every boot.
 */
export async function syncHappyView(client: HappyViewClient, rootDid: string): Promise<void> {
	const [job] = await client.backfill(COLLECTION.project, [rootDid]);
	const status = await client.awaitBackfill(job, BACKFILL_WAIT_MS);

	if (BACKFILL_FAILED.has(status ?? '')) throw new Error(`HappyView's backfill of ${rootDid} ${status}`);
}
