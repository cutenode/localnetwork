import { json } from '@sveltejs/kit';
import { z } from 'zod';
import type { RequestHandler } from './$types';

const notifySpaceUpdateInput = z.object({
	space: z.string(),
	token: z.string().max(512),
	// A group notice reads its writer and revision. A field of the wrong type is left out, as the syncer reads none.
	update: z.object({
		$type: z.string(),
		repo: z.string().optional().catch(undefined),
		repoRev: z.string().optional().catch(undefined)
	})
});

/** Updates that need a fresh credential: the authority renews a lapsed registration with it, and confirms a deletion. */
const REAUTHORIZE = new Set([
	'com.atproto.space.notifySpaceUpdate#spaceDeleted',
	'com.atproto.space.notifySpaceUpdate#registrationExpired'
]);

/**
 * A space's updates, sent by its host to the endpoint the syncer or a group space read registered, with a token only
 * the two of them hold. A watched space's starts a sync, which reads what changed from the host rather than trusting
 * the notice. A group space's reads what its writer changed to decide who to tell, unless pauseGroupNotifications is on.
 */
export const POST: RequestHandler = async ({ request, locals }) => {
	const { app, flags, log } = locals;
	const input = notifySpaceUpdateInput.safeParse(await request.json().catch(() => null));

	if (!input.success) return json({ error: 'InvalidRequest' }, { status: 400 });
	const { space, token, update } = input.data;

	if (await app.syncer.isRegistered(space, token)) {
		const sync = REAUTHORIZE.has(update.$type) ? app.syncer.reauthorize(space) : app.syncer.sync(space);
		void sync.catch((error) => log.warn('notified sync failed', { err: error, space }));

		return json({});
	}

	if (!(await app.groupNotices.isRegistered(space, token))) {
		log.warn('rejected notifySpaceUpdate', { space });

		return json({ error: 'AuthenticationRequired' }, { status: 401 });
	}

	if (flags.pauseGroupNotifications) {
		log.info('group notices paused', { space, flag: 'pauseGroupNotifications' });

		return json({});
	}

	void app.groupNotices
		.handle(space, update)
		.catch((error) => log.warn('notified group read failed', { err: error, space }));

	return json({});
};
