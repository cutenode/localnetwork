import { error } from '@sveltejs/kit';
import { profileHref } from '#lib/format.ts';
import { savePage } from '#lib/server/edit-mode.ts';
import { clientIp, keptSearch, requireViewer } from '#lib/server/http.ts';
import { mixEditMode, mixFieldValues, saveMix } from '#lib/server/mix-editor.ts';
import { loadMixPage } from '#lib/server/mix-page.ts';
import { pageAccount } from '#lib/server/profile-page.ts';
import { djShown, nthMix } from '#lib/server/shown-performer.ts';
import type { Actions, PageServerLoad } from './$types';

/**
 * One of a DJ's mixes with its tracklist, under their address, by its place on their profile, with the page's `meta`
 * (loadMixPage), and edit mode for the DJ (mixEditMode).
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
	const page = await loadMixPage(event, djShown(profile), profileHref(account), params.n, canEdit ? ['page.edit'] : []);
	// SAFETY: loadMixPage found this mix, or it would have thrown its 404.
	const found = nthMix(profile.record.performer?.mixes, params.n)!;

	return { ...page, ...(await mixEditMode(locals, event.url, profile, found)) };
};

export const actions: Actions = {
	/** Edit mode's save (savePage): the mix, in the DJ's own profile, which only they can write. */
	save: async (event) => {
		const { locals, params, request, url } = event;
		const viewer = requireViewer(locals, url);
		const account = await pageAccount(locals, params.handle, '', clientIp(event));

		if (account.did !== viewer.did) error(403, 'Only the DJ whose mix this is can change it');
		const form = await request.formData();

		return savePage(
			event,
			form,
			(version) => saveMix(locals.app, viewer, params.n, form, version),
			async () => {
				// SAFETY: a stale save read the profile and found the mix before refusing, so both are there.
				const latest = (await locals.app.profiles.get(viewer.did))!;

				return { version: latest.cid, values: mixFieldValues(nthMix(latest.record.performer?.mixes, params.n)!.mix) };
			}
		);
	}
};
