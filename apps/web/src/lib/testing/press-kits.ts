import type { BookingDetailsPanelData } from '#lib/types.ts';

/** Booking details, for the booking details stories and tests. */

/** Neon's booking details panel, with two fee levels, one priced, as the people who answer their bookings see it. */
export const NEON_DETAILS: BookingDetailsPanelData = {
	name: 'Neon Tide',
	details: {
		bookingEmail: 'bookings@neon-tide.test',
		bookingPhone: '+49 30 1234567',
		rateNotes: 'Travel and one night of hotel on top.',
		techRider: '2x CDJ-3000, DJM-V10, booth monitors',
		fees: [{ tier: 'established', label: 'Club nights', currency: 'EUR', minAmount: 800, maxAmount: 1200 }]
	},
	updatedAt: '2026-10-20T12:00:00Z',
	editable: true,
	receipts: [{ staff: { did: 'did:plc:ada', handle: 'ada.test' }, at: '2026-10-28T09:15:00Z' }],
	fees: [
		{ tier: 'established', label: 'Club nights', currency: 'EUR', min: '800', max: '1200' },
		{ tier: 'headliner', label: 'Festivals', currency: '', min: '', max: '' }
	]
};
