import { djTeam, managingFor, newKitActions, newKitPage } from '#lib/server/press-kit-pages.ts';
import type { Actions, PageServerLoad, RequestEvent } from './$types';

/** A new press kit of a DJ's, which only they and the people who manage their press kits can start, with its `meta`. */
export const load: PageServerLoad = async (event) => {
	const { account, team } = await djTeam(event);
	const isThem = event.locals.viewer?.did === account.did;

	return newKitPage(event.locals, event.url, { team, mixesHref: isThem ? '/dashboard/profile' : team.href });
};

export const actions: Actions = newKitActions(managingFor(async (event: RequestEvent) => (await djTeam(event)).team));
