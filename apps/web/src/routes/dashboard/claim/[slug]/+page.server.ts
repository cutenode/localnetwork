import { error, redirect } from '@sveltejs/kit';
import { requestHref } from '#lib/requests.ts';
import { parseClaim } from '#lib/server/forms/claim.ts';
import { act, optionalText, requireViewer, stringValues } from '#lib/server/http.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ params, locals, url }) => {
	const viewer = requireViewer(locals, url);
	const project = await locals.app.projects.bySlug(params.slug);

	if (!project || project.status === 'archived') error(404, 'Project not found');

	if (project.managers.includes(viewer.did)) redirect(303, `/dashboard/projects/${project.slug}`);

	return { project, claimant: { did: viewer.did, handle: viewer.handle } };
};

export const actions: Actions = {
	default: async ({ request, params, locals, url }) => {
		const viewer = requireViewer(locals, url);
		const project = await locals.app.projects.bySlug(params.slug);

		if (!project) error(404, 'Project not found');
		const form = await request.formData();

		const result = await act(async () => {
			const submitted = await locals.app.requests.submit({
				actor: viewer,
				kind: 'claim',
				projectUri: project.uri,
				claim: parseClaim(form),
				message: optionalText(form, 'message', 20_000)
			});

			return { submitted: requestHref(submitted) };
		}, stringValues(form));

		if ('submitted' in result) redirect(303, `${result.submitted}?submitted=1`);

		return result;
	}
};
