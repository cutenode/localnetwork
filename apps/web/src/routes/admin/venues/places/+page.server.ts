import { parseOsmElement } from '#lib/osm.ts';
import { UserError } from '#lib/server/core.ts';
import { act, requireStaff, text } from '#lib/server/http.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, url }) => {
	const viewer = requireStaff(locals, url);

	return { venues: await locals.app.venuePlaces.list(viewer) };
};

/** The venue and place a confirm or dismiss names. */
function suggestion(form: FormData) {
	const element = parseOsmElement(text(form, 'osm', 40));

	if (!element) throw new UserError('Pick a place');

	return { space: text(form, 'space', 500), element };
}

export const actions: Actions = {
	find: async ({ locals, url }) => {
		const viewer = requireStaff(locals, url);

		return act(async () => {
			const { venues } = await locals.app.venuePlaces.find(viewer);

			if (venues === 0) return { success: 'Every venue with a location has a place or suggestions' };

			return { success: `Searching for ${venues === 1 ? '1 venue' : `${venues} venues`}. Reload in a minute.` };
		});
	},
	confirm: async ({ locals, url, request }) => {
		const viewer = requireStaff(locals, url);
		const form = await request.formData();

		return act(async () => {
			const { space, element } = suggestion(form);
			await locals.app.venuePlaces.confirm(viewer, space, element);

			return { success: 'Place set' };
		});
	},
	dismiss: async ({ locals, url, request }) => {
		const viewer = requireStaff(locals, url);
		const form = await request.formData();

		return act(async () => {
			const { space, element } = suggestion(form);
			await locals.app.venuePlaces.dismiss(viewer, space, element);

			return { success: 'Dismissed' };
		});
	}
};
