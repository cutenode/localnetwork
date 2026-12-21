import { AtUri } from '@atproto/syntax';
import { USERINPUT } from '#lib/bug-report.ts';
import { BSKY_FOLLOW, BSKY_PROFILE, CALENDAR_EVENT, COLLECTION, KEYTRACE_CLAIM, VERIFICATION } from '#lib/nsid.ts';
import type { Core } from '../core';
import { REFUSED } from './backfills';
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

/**
 * The follows HappyView keeps only once what they rest on is kept: a Local Network follow when the profile or listing it
 * follows is, and a Bluesky follow when its author's press kit reads follows. A sync from an empty HappyView re-reads
 * them after the rest (scripts/lib/happyview-parity.ts). @internal
 */
export const FOLLOWS = new Set<string>([BSKY_FOLLOW, COLLECTION.follow]);

/**
 * A collection HappyView re-reads after a new record script, and the accounts it re-reads it from. Without `accounts`,
 * it re-reads every account the relay lists as holding the collection.
 */
export type RefreshTarget = { collection: string; accounts?: () => Promise<string[]> };

/**
 * What the app has HappyView re-read for older records: each of DJ_COLLECTIONS from the root and every DJ the directory
 * lists (`djs`, asked once), the root's verifications, DJ listings, listings, `performer.formerly` records, unclaimed
 * DJs and city points, the bug report space from its owner when there is one, then FOLLOWS: the Bluesky follows
 * `followReaders` names, and Local Network follows from every account that has any, since anyone can follow and the app
 * keeps no list of them.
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
		{ collection: VERIFICATION, accounts: root },
		{ collection: COLLECTION.listingProfile, accounts: root },
		{ collection: COLLECTION.listing, accounts: root },
		{ collection: COLLECTION.performerFormerly, accounts: root },
		{ collection: COLLECTION.performerUnclaimed, accounts: root },
		{ collection: COLLECTION.city, accounts: root },
		...(spaceOwner ? [{ collection: USERINPUT.space, accounts: async () => [spaceOwner] }] : []),
		{ collection: BSKY_FOLLOW, accounts: sources.followReaders },
		{ collection: COLLECTION.follow }
	];
}

/**
 * Asks HappyView to re-read `collection` from each account `accounts` lists (every account that has it, without
 * `accounts`), once per `version` of its record script
 * (the handler HappyView serves and the modules it imports, `recordScriptVersions`), which only applies to records
 * HappyView reads after it. A deploy that changes the script changes its version, so the re-reads follow the deploy.
 * The version is kept in the app's database once every re-read has started, so a failure or a restart before then tries
 * again, and a later boot doesn't. It's kept too when HappyView refuses to re-read accounts of `collection`, as the
 * hosted instance does, since asking again gets the same answer; that's logged. Starts one job per 500 accounts and
 * doesn't wait for them to finish.
 */
export async function refreshForScript(
	core: Pick<Core, 'db' | 'logger'>,
	directory: HappyViewClient,
	{ collection, version, accounts }: RefreshTarget & { version: string }
): Promise<void> {
	const key = `happyview_refreshed:${collection}`;
	const done = await core.db.selectFrom('kv').select('value').where('key', '=', key).executeTakeFirst();

	if (done?.value === version) return;
	const dids = await accounts?.();
	const counted = { collection, accounts: dids?.length ?? 'all' };
	core.logger.info('having HappyView re-read a collection for a new script', counted);

	try {
		if (!(await directory.backfill(collection, dids))) core.logger.info(REFUSED, counted);
	} catch (error) {
		core.logger.warn('could not have HappyView re-read a collection', { err: error, ...counted });

		return;
	}

	await core.db
		.insertInto('kv')
		.values({ key, value: version })
		.onConflict((conflict) => conflict.column('key').doUpdateSet({ value: version }))
		.execute();
}
