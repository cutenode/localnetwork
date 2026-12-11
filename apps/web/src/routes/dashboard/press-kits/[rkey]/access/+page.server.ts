import { kitAccessActions, kitAccessPage, kitManaging } from '#lib/server/press-kit-pages.ts';
import type { Actions, PageServerLoad, RequestEvent } from './$types';

/** Who asked to see one of the press kits the viewer manages, and who can: a DJ's, found by its key. */
export const load: PageServerLoad = async ({ locals, url, params }) =>
	kitAccessPage(locals, await kitManaging(locals, url, params.rkey), params.rkey);

export const actions: Actions = kitAccessActions(({ locals, url, params }: RequestEvent) =>
	kitManaging(locals, url, params.rkey)
);
