import { error } from '@sveltejs/kit';
import type { Viewer } from '#lib/types.ts';
import type { AccountStatus } from './atproto/account-status';
import { labelerName, type Takedown } from './atproto/takedown-labels';
import { profileUri } from './services/profiles';

type Notice = { title: string; message: string };

/** What staff are told hid a page: the labeler's takedown. */
const takedownReason = (takedown: Takedown) =>
	`Hidden by a ${takedown.val} label from ${labelerName(takedown)}, applied ${takedown.cts.slice(0, 10)}.`;

/** What staff are told hid a page about `dids`: a takedown on an account or its profile, else what their PDS says. */
async function whyHidden(app: App.Locals['app'], dids: readonly string[], statuses: AccountStatus[]) {
	const takedown = await app.core.takedowns(dids.flatMap((did) => [did, profileUri(did)]));

	return takedown
		? takedownReason(takedown)
		: `Hidden because the account's PDS says it's ${[...new Set(statuses)].join(', ')}.`;
}

/**
 * Hides a page about the accounts in `dids` once none of them is active (ADR 0020): 410 when every one was deleted,
 * else 404, each saying so in `copy` without saying why. One that's only deactivated can come back, so a mix of
 * deleted and inactive accounts answers 404. A page with no accounts to ask stays up. Staff (`viewer`) are told why.
 */
export async function hideUnlessActive(
	app: App.Locals['app'],
	dids: readonly string[],
	copy: { deleted: Notice; inactive: Notice },
	viewer?: Viewer | null
): Promise<void> {
	const statuses = await Promise.all(dids.map((did) => app.core.accountStatuses.status(did)));

	if (statuses.length === 0 || statuses.includes('active')) return;
	const reason = viewer?.isStaff ? await whyHidden(app, dids, statuses) : undefined;

	if (statuses.every((status) => status === 'deleted')) error(410, { status: 410, ...copy.deleted, reason });

	error(404, { status: 404, ...copy.inactive, reason });
}

/**
 * Hides a page about the record at `uri` while the moderation labeler has a takedown in force on it, as if the record
 * weren't there (`missing`). Staff (`viewer`) are told why.
 */
export async function hideTakenDown(
	app: App.Locals['app'],
	uri: string,
	missing: string,
	viewer: Viewer | null
): Promise<void> {
	const takedown = await app.core.takedowns([uri]);

	if (!takedown) return;

	error(404, { status: 404, message: missing, reason: viewer?.isStaff ? takedownReason(takedown) : undefined });
}
