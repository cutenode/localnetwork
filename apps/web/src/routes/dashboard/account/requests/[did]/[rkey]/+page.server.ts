import { error, redirect } from '@sveltejs/kit';
import { claimTerms, requestHref } from '#lib/requests.ts';
import { parseClaim } from '#lib/server/forms/claim.ts';
import { act, optionalText, requireViewer, stringValues } from '#lib/server/http.ts';
import type { Actions, PageServerLoad } from './$types';

async function loadOwn(locals: App.Locals, url: URL, params: { did: string; rkey: string }) {
	const viewer = requireViewer(locals, url);
	const request = await locals.app.requests.byKey(params.did, params.rkey);

	if (!request || (request.requester.did !== viewer.did && !viewer.isStaff)) error(404, 'Request not found');

	return { viewer, request };
}

export const load: PageServerLoad = async ({ params, locals, url }) => {
	const { request } = await loadOwn(locals, url, params);

	return { request, submitted: url.searchParams.has('submitted') };
};

export const actions: Actions = {
	withdraw: async ({ params, locals, url }) => {
		const { viewer, request } = await loadOwn(locals, url, params);

		return act(async () => {
			await locals.app.requests.withdraw(viewer, request.uri);

			return { success: 'Request withdrawn' };
		});
	},
	revise: async ({ params, locals, url, request: httpRequest }) => {
		const { viewer, request } = await loadOwn(locals, url, params);
		const form = await httpRequest.formData();

		const result = await act(async () => {
			const message = optionalText(form, 'message', 20_000) ?? '';

			await locals.app.requests.revise(
				viewer,
				request.uri,
				request.kind === 'claim' ? { claim: parseClaim(form, claimTerms(request.record)), message } : { message }
			);

			return { revised: true };
		}, stringValues(form));

		if ('revised' in result) redirect(303, requestHref(request));

		return result;
	}
};
