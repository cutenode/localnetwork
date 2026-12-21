import { error } from '@sveltejs/kit';
import { unlessOffline } from '#lib/server/happyview/offline.ts';
import { nextNights, soon } from '#lib/server/home.ts';
import { requireViewer } from '#lib/server/http.ts';
import { profileUri } from '#lib/server/services/profiles.ts';
import type { PageServerLoad } from './$types';

/** A year ahead is as far as anyone books; further out is a plan, not a night to keep an eye on. */
const DAYS_AHEAD = 365;

export const load: PageServerLoad = async ({ locals, url, parent }) => {
	// Behind a release flag while it's tried against real bookings; off, the page isn't there.
	if (!locals.flags.dashboardCalendar) error(404, 'Not found');

	const viewer = requireViewer(locals, url);
	const { sections } = await parent();

	// Whose shows are the viewer's nights: theirs as a DJ.
	const performers = unlessOffline(locals.log, async () => [
		...(await locals.app.performerRegistry.links([profileUri(viewer.did)])).values()
	]);

	// The events they said Going or Interested to, which only they see here.
	const plans = unlessOffline(locals.log, () => locals.app.rsvps.plans(viewer.did));

	// Home's next nights, all of them, and their plans: the directory's shows can be slow, so this streams when they are.
	const nights = locals.app.bookings.threadsFor(viewer.did).then(async (threads) =>
		nextNights(locals, viewer, threads, await performers, await sections, {
			shown: Infinity,
			ahead: DAYS_AHEAD,
			plans: await plans
		})
	);

	const { value } = await soon(nights);

	return { nights: value };
};
