import { error } from '@sveltejs/kit';
import { profileHref } from '#lib/format.ts';
import { clientIp, keptSearch } from '#lib/server/http.ts';
import { loadMixPage } from '#lib/server/mix-page.ts';
import { pageAccount } from '#lib/server/profile-page.ts';
import { djShown } from '#lib/server/shown-performer.ts';
import type { PageServerLoad } from './$types';

/**
 * One of a DJ's mixes with its tracklist, under their address, by its place on their profile, with the page's `meta`
 * (loadMixPage).
 */
export const load: PageServerLoad = async (event) => {
	const { params, locals } = event;

	const account = await pageAccount(
		locals,
		params.handle,
		`/mixes/${params.n}${keptSearch(event.url)}`,
		clientIp(event)
	);

	const profile = await locals.app.profiles.get(account.did);

	if (!profile) error(404, 'No mix here');

	const canEdit = !!locals.viewer && (locals.viewer.did === account.did || locals.viewer.isStaff);

	return loadMixPage(event, djShown(profile), profileHref(account), params.n, canEdit ? ['page.edit'] : []);
};
