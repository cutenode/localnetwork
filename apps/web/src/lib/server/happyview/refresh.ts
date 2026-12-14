import { AtUri } from '@atproto/syntax';
import { USERINPUT } from '#lib/bug-report.ts';
import { BSKY_FOLLOW, BSKY_PROFILE, CALENDAR_EVENT, COLLECTION, KEYTRACE_CLAIM, VERIFICATION } from '#lib/nsid.ts';
import type { Core } from '../core';
import type { HappyViewClient } from './client';

/**
 * The collections HappyView keeps that the site reads per DJ the directory lists, re-read from the root too: their
 * sets, recordings and stats, press kits and calendar events, their Local Network profile, their Bluesky profile for
 * verification statuses, and their Keytrace proofs. Jetstream only brings records written after HappyView started
 * keeping them, so each DJ's older ones are re-read: once per version of the collection's record script, and when
 * they're listed.
 */
export const DJ_COLLECTIONS = [
	COLLECTION.djSet,
	COLLECTION.djRecording,
	COLLECTION.djProfile,
	COLLECTION.epk,
	CALENDAR_EVENT,
	COLLECTION.profile,
	BSKY_PROFILE,
	KEYTRACE_CLAIM
];

/** A collection HappyView re-reads after a new record script, and the accounts it re-reads it from. */
export type RefreshTarget = { collection: string; accounts: () => Promise<string[]> };

/**
 * What the app has HappyView re-read for older records: each of DJ_COLLECTIONS from the root and every DJ the directory
 * lists (`djs`, asked once), the follows `followReaders` names, the root's verifications, DJ listings, listings,
 * `performer.formerly` records and unclaimed DJs, and the bug report space from its owner when there is one.
 */
export function refreshTargets(
	rootDid: string,
	sources: { djs: () => Promise<string[]>; followReaders: () => Promise<string[]>; userinputSpace?: string }
): RefreshTarget[] {
	let djs: Promise<string[]> | undefined;
	const root = async () => [rootDid];
	const spaceOwner = sources.userinputSpace && new AtUri(sources.userinputSpace).host;

	return [
		...DJ_COLLECTIONS.map((collection) => ({
			collection,
			accounts: () => (djs ??= sources.djs().then((dids) => [rootDid, ...dids]))
		})),
		{ collection: BSKY_FOLLOW, accounts: sources.followReaders },
		{ collection: VERIFICATION, accounts: root },
		{ collection: COLLECTION.listingProfile, accounts: root },
		{ collection: COLLECTION.listing, accounts: root },
		{ collection: COLLECTION.performerFormerly, accounts: root },
		{ collection: COLLECTION.performerUnclaimed, accounts: root },
		...(spaceOwner ? [{ collection: USERINPUT.space, accounts: async () => [spaceOwner] }] : [])
	];
}

/**
 * Asks HappyView to re-read `collection` from each account `accounts` lists, once per `version` of its record script
 * (the handler HappyView serves and the modules it imports, `recordScriptVersions`), which only applies to records
 * HappyView reads after it. A deploy that changes the script changes its version, so the re-reads follow the deploy.
 * The version is kept in the app's database once every re-read has started, so a failure or a restart before then tries
 * again, and a later boot doesn't. Starts one job per 500 accounts and doesn't wait for them to finish.
 */
export async function refreshForScript(
	core: Pick<Core, 'db' | 'logger'>,
	directory: HappyViewClient,
	{ collection, version, accounts }: { collection: string; version: string; accounts: () => Promise<string[]> }
): Promise<void> {
	const key = `happyview_refreshed:${collection}`;
	const done = await core.db.selectFrom('kv').select('value').where('key', '=', key).executeTakeFirst();

	if (done?.value === version) return;
	const dids = await accounts();
	core.logger.info('having HappyView re-read a collection for a new script', { collection, accounts: dids.length });

	try {
		await directory.backfill(collection, dids);
	} catch (error) {
		core.logger.warn('could not have HappyView re-read a collection', {
			err: error,
			collection,
			accounts: dids.length
		});

		return;
	}

	await core.db
		.insertInto('kv')
		.values({ key, value: version })
		.onConflict((conflict) => conflict.column('key').doUpdateSet({ value: version }))
		.execute();
}
