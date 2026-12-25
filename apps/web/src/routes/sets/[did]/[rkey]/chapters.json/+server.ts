import { error } from '@sveltejs/kit';
import { setChapters } from '#lib/mix/chapters.ts';
import { hideTakenDown } from '#lib/server/active-accounts.ts';
import { hideInactiveAccount } from '#lib/server/profile-page.ts';
import type { RequestHandler } from './$types';

/** A set's tracklist as Podcasting 2.0 JSON chapters, for podcast apps playing its recording. */
export const GET: RequestHandler = async ({ params, locals }) => {
	await hideInactiveAccount(locals.app, params.did);
	const set = await locals.app.recordings.set(params.did, params.rkey);

	if (!set) error(404, 'No set here');
	await hideTakenDown(locals.app, set.uri, 'No set here', null);

	// The Podcasting 2.0 JSON chapters format's media type.
	return new Response(JSON.stringify(setChapters(set)), {
		headers: { 'content-type': 'application/json+chapters', 'cache-control': 'public, max-age=300' }
	});
};
