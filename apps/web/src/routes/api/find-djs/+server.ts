import { error, json } from '@sveltejs/kit';
import type { FindDjsStanding } from '#lib/find-djs.ts';
import { findDjs } from '#lib/server/profile-editor.ts';
import type { RequestHandler } from './$types';

/**
 * Where the signed-in DJ stands with Find DJs, asked for by the edit bar's menu on their profile when it opens while
 * they view the page (edit mode loads it with the page), so nobody else's view of a profile reads it.
 */
export const GET: RequestHandler = async ({ locals }) => {
	if (!locals.viewer) error(401, 'Sign in to see where you stand with Find DJs');

	return json((await findDjs(locals.app, locals.viewer)) satisfies FindDjsStanding, {
		headers: { 'cache-control': 'private, no-store' }
	});
};
