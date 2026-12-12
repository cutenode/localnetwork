import type { BookingDetailsPanelData, Fee, PerformerTeam } from '#lib/types.ts';
import { feeRows, parseBookingDetailsForm } from './forms/booking-details';
import { act, requireViewer } from './http';

/**
 * The booking details panel for a performer whose public fee levels are `fees`, when the signed-in viewer may read
 * them (BookingDetailsService.read: the people who answer its bookings, and staff, whose read is logged), else null.
 */
export async function bookingDetailsPanel(
	locals: Pick<App.Locals, 'app' | 'viewer'>,
	team: PerformerTeam,
	fees: Fee[] = []
): Promise<BookingDetailsPanelData | null> {
	const { viewer, app } = locals;
	const view = viewer && (await app.bookingDetails.read(viewer, team));

	return view && { ...view, name: team.name, fees: feeRows(fees, view.details.fees) };
}

/**
 * Saves the booking details form for the performer, whose public fee levels are `fees`. A refusal says why and leaves
 * the form as it was typed (the panel keeps it with scripts on).
 */
export async function saveBookingDetails(
	{ locals, url, request }: { locals: App.Locals; url: URL; request: Request },
	team: PerformerTeam,
	fees: Fee[] = []
) {
	const viewer = requireViewer(locals, url);
	const form = await request.formData();

	return act(async () => {
		await locals.app.bookingDetails.save(viewer, team, parseBookingDetailsForm(form, fees));

		return { success: 'Booking details saved' };
	});
}
