import { error, redirect } from '@sveltejs/kit';
import { decidedNotice, reviewHref } from '#lib/requests.ts';
import { DECISION_OUTCOMES } from '#lib/server/services/requests.ts';
import { act, requireStaff, text } from '#lib/server/http.ts';
import type { RequestView } from '#lib/types.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ params, locals, url }) => {
	requireStaff(locals, url);
	const { app } = locals;
	const request = await app.requests.byKey(params.did, params.rkey);

	if (!request) error(404, 'Request not found');

	const [history, trail] = await Promise.all([
		app.requests.list({ requester: request.requester.did, limit: 20 }),
		app.audit.list({ subject: request.uri, limit: 50 })
	]);

	// A verification vouches for the account itself, so only a claim on an unclaimed DJ that says it's them leads to one:
	// a venue's owner or a DJ's manager is someone else.
	const relationship = request.record.claim?.relationship;

	const verifiable =
		locals.viewer?.isAdmin &&
		request.kind === 'claim' &&
		request.status === 'approved' &&
		(relationship === 'self' || relationship === 'member');

	return {
		request,
		listing: request.kind === 'list' ? await listingReview(locals.app, request) : null,
		decided: decidedNotice(url.searchParams.get('decided')),
		history: history.filter((item) => item.uri !== request.uri),
		trail,
		// Streamed, so the page shows while the root's verifications are read.
		verification: verifiable
			? app.verifications
					.statuses([request.requester.did])
					.then((statuses) => statuses?.[request.requester.did] ?? null)
			: null
	};
};

/**
 * What staff check before listing a DJ: their profile as it is now, whether it changed since they asked, and whether
 * it's listed already.
 */
async function listingReview(app: App.Locals['app'], request: RequestView) {
	const [profile, listed] = await Promise.all([
		app.profiles.get(request.requester.did),
		app.djListings.get(request.requester.did)
	]);

	return {
		profile,
		changed: !!profile && profile.cid !== request.record.listing?.cid,
		listed: !!listed
	};
}

export const actions: Actions = {
	decide: async ({ params, locals, url, request: httpRequest }) => {
		const viewer = requireStaff(locals, url);
		const request = await locals.app.requests.byKey(params.did, params.rkey);

		if (!request) error(404, 'Request not found');
		const form = await httpRequest.formData();
		const choice = text(form, 'outcome', 32);
		const outcome = DECISION_OUTCOMES.find((value) => value === choice);

		return act(async () => {
			if (!outcome) return { error: 'Choose a decision' };
			await locals.app.requests.decide({
				actor: viewer,
				uri: request.uri,
				outcome,
				reason: text(form, 'reason', 10_000)
			});

			// On to the oldest request still waiting that this moderator can review, so a queue is worked through in order.
			const next = (await locals.app.requests.list({ status: 'pending' })).find(
				(item) => item.requester.did !== viewer.did
			);

			const approved = outcome === 'approved';

			const decided = !approved
				? outcome
				: request.kind === 'list'
					? 'listed'
					: request.record.space
						? 'owner'
						: 'claimed';

			redirect(303, `${next ? reviewHref(next) : '/admin/requests'}?decided=${decided}`);
		});
	}
};
