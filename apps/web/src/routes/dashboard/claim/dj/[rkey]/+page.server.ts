import { error, fail, redirect } from '@sveltejs/kit';
import { profileHref } from '#lib/format.ts';
import { claimTerms, requestHref } from '#lib/requests.ts';
import { parseClaim } from '#lib/server/forms/claim.ts';
import { act, optionalText, requireFlag, requireViewer, stringValues } from '#lib/server/http.ts';
import { unclaimedDjPath } from '#lib/space-paths.ts';
import type { Actions, PageServerLoad } from './$types';

/**
 * The DJ named by the address, for the DJ to claim: anyone signed in can ask, since proving it is the claim. One
 * someone already claimed sends them on to the profile that has it.
 */
async function claimed(locals: App.Locals, url: URL, rkey: string) {
	const viewer = requireViewer(locals, url);

	requireFlag(locals, 'spacePages');
	const dj = await locals.app.unclaimedDjs.byRkey(rkey);

	if (!dj) error(404, 'DJ not found');

	if (dj.claimedBy) redirect(303, profileHref(await locals.app.accounts.view(dj.claimedBy)));

	return { viewer, dj };
}

export const load: PageServerLoad = async ({ params, locals, url }) => {
	const { viewer, dj } = await claimed(locals, url, params.rkey);

	return {
		dj: { uri: dj.uri, name: dj.name, links: dj.links, path: unclaimedDjPath(dj.rkey, dj.name) },
		claimant: { did: viewer.did, handle: viewer.handle }
	};
};

export const actions: Actions = {
	/** Claims it at once when one of the viewer's Keytrace proofs is of one of its links. */
	keytrace: async ({ params, locals, url }) => {
		const { viewer, dj } = await claimed(locals, url, params.rkey);

		const result = await act(async () => {
			await locals.app.unclaimedDjs.proveWithKeytrace(viewer, dj.rkey);

			return { claimed: true };
		});

		if ('claimed' in result) redirect(303, profileHref({ did: viewer.did, handle: viewer.handle }));

		// Its own field, so the page shows the refusal beside the Keytrace button rather than the claim form.
		return fail(result.status, { keytraceError: result.data.error });
	},
	/** Asks staff to check the claim. */
	claim: async ({ request, params, locals, url }) => {
		const { viewer, dj } = await claimed(locals, url, params.rkey);
		const form = await request.formData();

		const result = await act(async () => {
			const submitted = await locals.app.requests.submit({
				actor: viewer,
				kind: 'claim',
				performer: dj.uri,
				claim: parseClaim(form, claimTerms({ performer: dj.uri })),
				message: optionalText(form, 'message', 20_000)
			});

			return { submitted: requestHref(submitted) };
		}, stringValues(form));

		if ('submitted' in result) redirect(303, `${result.submitted}?submitted=1`);

		return result;
	}
};
