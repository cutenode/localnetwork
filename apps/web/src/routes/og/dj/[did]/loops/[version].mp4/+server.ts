import { clipResponse } from '#lib/server/og/clips.ts';
import { hideInactiveAccount } from '#lib/server/profile-page.ts';
import type { RequestHandler } from './$types';

/**
 * The loop of one of a DJ's cards (loops.ts), once it's made, at the version a hash of what the card shows names. It
 * goes with their account, as their cards do.
 */
export const GET: RequestHandler = async ({ params, locals, request, url }) => {
	await hideInactiveAccount(locals.app, params.did);

	return clipResponse(await locals.app.clips.file(url.pathname), request.headers.get('range'), params.version);
};
