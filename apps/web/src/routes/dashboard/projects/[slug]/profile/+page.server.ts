import { redirect } from '@sveltejs/kit';
import { requestHref } from '#lib/requests.ts';
import {
	parseAvatar,
	parseDetails,
	parseProfile,
	profileToValues,
	withTracklists
} from '#lib/server/forms/sections.ts';
import { formValues } from '#lib/form-values.ts';
import { act, optionalText, requireViewer } from '#lib/server/http.ts';
import { requireManager } from '#lib/server/manage.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, url, parent }) => {
	const { project } = await parent();
	const viewer = requireViewer(locals, url);
	// Keep editing the request that's already open instead of starting over from the published profile.
	const open = await locals.app.requests.openUpdate(project.uri, viewer.did);

	if (open) redirect(303, requestHref(open));
	const details = await locals.app.projects.details(project.uri);

	return {
		values: profileToValues(project.profile, details),
		geocoder: locals.app.geocoder.enabled,
		// Streamed, so the form shows while HappyView reads the managers' sets.
		sets: locals.app.sets.published(project.managers)
	};
};

export const actions: Actions = {
	default: async ({ request, params, locals, url }) => {
		const { viewer, project } = await requireManager(locals, url, params.slug);
		const form = await request.formData();

		const result = await act(async () => {
			let profile = parseProfile(form);

			if (form.get('removeAvatar') !== 'on' && project.profile.avatar)
				profile = { ...profile, avatar: project.profile.avatar };
			const withFiles = await withTracklists(form, profile, [project.profile]);

			const submitted = await locals.app.requests.submit({
				actor: viewer,
				kind: 'update',
				projectUri: project.uri,
				profile: withFiles.profile,
				details: parseDetails(form),
				avatar: await parseAvatar(form),
				tracklists: withFiles.tracklists,
				message: optionalText(form, 'message', 20_000)
			});

			return { submitted: requestHref(submitted) };
		}, formValues(form));

		if ('submitted' in result) redirect(303, `${result.submitted}?submitted=1`);

		return result;
	}
};
