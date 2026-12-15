import { redirect } from '@sveltejs/kit';
import { profileHref } from '#lib/format.ts';
import { requireViewer } from '#lib/server/http.ts';
import type { RequestHandler } from './$types';

/** Profiles are edited on the profile page now (LOC-645), so the old editor's address opens it there. */
export const GET: RequestHandler = ({ locals, url }) => {
	redirect(303, `${profileHref(requireViewer(locals, url))}?edit`);
};
