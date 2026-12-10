import { error, redirect } from '@sveltejs/kit';
import { performerFacts } from '#lib/components/PerformerFacts.svelte';
import { placeLabel, profileHref } from '#lib/format.ts';
import { rkeyOf } from '#lib/server/atproto/spaces.ts';
import { parseShow } from '#lib/server/forms/show.ts';
import { act, requireViewer, stringValues, text } from '#lib/server/http.ts';
import { parsePerformerUri } from '#lib/server/performer-uri.ts';
import { takesInquiries } from '#lib/server/services/booking-performers.ts';
import { inquiryDefaults, inquiryValues } from '#lib/shows.ts';
import type { Viewer } from '#lib/types.ts';
import type { Actions, PageServerLoad } from './$types';

/** The viewer's planner show `rkey`, to start the inquiry from, or null when it can't be read. */
async function plannerShow(locals: App.Locals, viewer: Viewer, rkey: string) {
	if (!rkey || !viewer.spacesCapable) return null;

	try {
		return await locals.app.planner.show(viewer, rkey);
	} catch (cause) {
		// The form still opens, just without the show's details.
		locals.log.warn('planner show unavailable for inquiry', { err: cause, rkey });

		return null;
	}
}

/** The DJ `?performer=` names, or a 404 when it names none. */
function named(locals: App.Locals, url: URL) {
	const uri = url.searchParams.get('performer') ?? '';
	const ref = parsePerformerUri(locals.app.core.rootDid, uri);

	if (ref?.kind !== 'dj') error(404, 'Pick a DJ to contact first');

	return { uri, ref };
}

/**
 * Who the inquiry goes to, as the form shows them: the listed DJ `?performer=<URI>` names. Anyone else is a 404, and
 * the DJ themself is sent back to their public page.
 */
async function recipient(locals: App.Locals, viewer: Viewer, url: URL) {
	const { app } = locals;
	const { uri, ref } = named(locals, url);

	const [listing, profile] = await Promise.all([app.djListings.get(ref.did), app.profiles.get(ref.did)]);

	const performer = takesInquiries(listing, profile) ? profile?.record.performer : undefined;

	// The account is looked up only for a DJ who takes inquiries, so `?performer=` can't have the site resolve any DID.
	const account = profile && performer ? await app.accounts.view(ref.did) : undefined;

	if (!profile || !performer || !account) error(404, 'Pick a DJ to contact first');

	if (ref.did === viewer.did) redirect(303, profileHref(account));
	const { name, location } = profile.record.basics;

	return {
		uri,
		name,
		avatarUrl: profile.avatarUrl,
		place: location ? placeLabel({ location }) : null,
		href: profileHref(account),
		performer
	};
}

export const load: PageServerLoad = async ({ locals, url }) => {
	const viewer = requireViewer(locals, url);

	const [{ performer, ...to }, promoting] = await Promise.all([
		recipient(locals, viewer, url),
		// Only a promoter sends one, so anyone else is shown how to turn that on instead of the form.
		locals.app.profiles.hasSection(viewer.did, 'promoter')
	]);

	// From the planner, the show's details go in; from the matcher, only its date.
	const show = promoting ? await plannerShow(locals, viewer, url.searchParams.get('show') ?? '') : null;

	const values = show
		? inquiryValues(show.details)
		: {
				...inquiryDefaults,
				date: url.searchParams.get('date')?.slice(0, 10) ?? ''
			};

	return {
		to,
		promoting,
		values,
		show: show && { rkey: show.rkey, title: show.details.title },
		// What the performer asks for, shown beside the budget so the offer can match it. Worded here, so the form's
		// page doesn't share PerformerFacts with the performer's public page (one more script for it to fetch).
		asks: performerFacts(performer)
			.filter((fact) => ['Fee', 'Fees', 'Slots', 'Set length'].includes(fact.term))
			.map((fact) => `${fact.term}: ${[fact.value].flat().join('; ')}.`),
		geocoder: locals.app.geocoder.enabled
	};
};

export const actions: Actions = {
	default: async ({ request, locals, url }) => {
		const viewer = requireViewer(locals, url);
		// Starting the thread checks the performer takes inquiries.
		const { uri: performerUri } = named(locals, url);
		const form = await request.formData();
		// The form posts back to the URL it came from, so the planner show is read again here rather than taken from it.
		const fromPlanner = await plannerShow(locals, viewer, url.searchParams.get('show') ?? '');

		const result = await act(async () => {
			const space = await locals.app.bookings.start({
				actor: viewer,
				performerUri,
				show: parseShow(form),
				message: text(form, 'message', 20_000),
				plannerShow: fromPlanner?.rkey
			});

			return { skey: rkeyOf(space) };
		}, stringValues(form));

		if ('skey' in result) redirect(303, `/dashboard/bookings/${result.skey}`);

		return result;
	}
};
