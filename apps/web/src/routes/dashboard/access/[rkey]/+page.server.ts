import { askForKit, askPage, kitByKey } from '#lib/server/press-kit-pages.ts';
import { requireViewer } from '#lib/server/http.ts';
import type { Actions, PageServerLoad } from './$types';

/** Where someone signed in asks to see the rest of a press kit, a DJ's, found by its key. */
export const load: PageServerLoad = async ({ locals, url, params }) =>
	askPage(locals, requireViewer(locals, url), await kitByKey(locals, params.rkey));

export const actions: Actions = { request: askForKit };
