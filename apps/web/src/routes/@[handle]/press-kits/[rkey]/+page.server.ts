import { djOwner } from '#lib/server/kit-owners.ts';
import { djTeam, editorActions, kitPage, managingFor } from '#lib/server/press-kit-pages.ts';
import type { Actions, PageServerLoad, RequestEvent } from './$types';

/**
 * One of a DJ's press kits, or its editor with `?edit` for the DJ and the people who manage their press kits, with the
 * page's `meta` (kitPage).
 */
export const load: PageServerLoad = async (event) =>
	kitPage(event.locals, event.url, await djOwner(event), event.params.rkey);

export const actions: Actions = editorActions(managingFor(async (event: RequestEvent) => (await djTeam(event)).team));
