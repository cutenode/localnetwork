import { redirect } from '@sveltejs/kit';
import { bookingDetailsPanel, saveBookingDetails } from '#lib/server/booking-details-panel.ts';
import { requireViewer } from '#lib/server/http.ts';
import type { Actions, PageServerLoad } from './$types';

/**
 * A DJ's own booking details: their booking contact and what each of their profile's fee levels costs, kept private
 * (BookingDetailsService). Someone without the DJ section on their profile goes back to the profile form.
 */
export const load: PageServerLoad = async ({ locals, url }) => {
	const viewer = requireViewer(locals, url);
	const { app } = locals;
	const profile = await app.profiles.get(viewer.did);
	const performer = profile?.record.performer;

	if (!performer) redirect(303, '/dashboard/profile');

	return { panel: await bookingDetailsPanel(locals, await app.teams.forDj(viewer.did), performer.fees) };
};

export const actions: Actions = {
	/** Saves them, starting the DJ's own space the first time, which their booking details space is keyed like. */
	save: async (event) => {
		const viewer = requireViewer(event.locals, event.url);
		const { app } = event.locals;

		const [team, profile] = await Promise.all([
			app.teams.ensureDjSpace(viewer, viewer.did),
			app.profiles.get(viewer.did)
		]);

		return saveBookingDetails(event, team, profile?.record.performer?.fees);
	}
};
