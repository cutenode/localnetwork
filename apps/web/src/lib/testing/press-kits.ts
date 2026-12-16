import type { KitPerformer } from '#lib/components/epk/PressKitPage.svelte';
import {
	ACCESS_PRESETS,
	type EpkCard,
	type EpkContent,
	type EpkGrantView,
	type EpkRequestView,
	type EpkView,
	type EpkWaiting,
	epkCard,
	kitLinks,
	type RequesterAbout
} from '#lib/epk.ts';
import { ADDRESS } from '#lib/places.ts';
import type { AccountView, BookingDetailsPanelData } from '#lib/types.ts';
import { NEON } from './profiles.ts';

/** Press kits, the people asking for them, and booking details, for the press kit and booking details stories. */

const ROOT = 'did:plc:root';

/** Neon's performer URI: a DJ is their own profile. */
export const NEON_PERFORMER = `at://${NEON}/computer.localnetwork.profile/self`;

/** Neon's press kit pages, under their profile. */
export const NEON_KITS = kitLinks('/@neon.test');

export const PROMOTER: AccountView = { did: 'did:plc:promoter', handle: 'promoter.test' };

export const PRESS: AccountView = { did: 'did:plc:press', handle: 'mixmag.test' };

/** Neon as their press kits show them. */
export const NEON_KIT_PERFORMER: KitPerformer = {
	name: 'Neon Tide',
	kind: 'DJ',
	avatarUrl: null,
	location: { $type: ADDRESS, locality: 'Berlin', country: 'DE' },
	tagline: 'Rolling, hypnotic techno',
	genres: ['techno', 'electro'],
	highlights: ['Four-year residency at Halle Nord'],
	fees: [{ tier: 'established', label: 'Club nights' }],
	setTypes: ['peak', 'closing']
};

/** One of Neon's published press kits, `rkey`, called `title`, with `record` over its usual fields. */
export const neonKit = (rkey: string, title: string, record: Partial<EpkView['record']> = {}): EpkView => ({
	uri: `at://${ROOT}/computer.localnetwork.epk/${rkey}`,
	did: ROOT,
	rkey,
	cid: `bafy${rkey}`,
	space: `ats://${ROOT}/computer.localnetwork.space.epk/${rkey}`,
	record: {
		performer: NEON_PERFORMER,
		title,
		headline: 'Rolling, hypnotic techno for late rooms',
		access: ACCESS_PRESETS[3].access,
		createdAt: '2026-10-01T12:00:00Z',
		updatedAt: '2026-10-20T12:00:00Z',
		...record
	}
});

/** Neon's press kits as their profile's Press kits tab lists them. */
export const NEON_CARDS: EpkCard[] = [
	epkCard(neonKit('3kclubs', 'Clubs'), NEON_KITS.view('3kclubs')),
	epkCard(neonKit('3kfest', 'Festivals', { headline: undefined }), NEON_KITS.view('3kfest'))
];

/** The rest of a press kit, filled in. */
export const NEON_CONTENT: EpkContent = {
	bio: 'Neon Tide plays long, patient techno sets that build from dub textures into peak-time pressure.',
	mixes: [{ title: 'Halle Nord closing set (promo)', url: 'https://soundcloud.com/example-neon-tide/halle-nord' }],
	quotes: [
		{ text: 'The best closing set we had all year.', source: 'Halle Nord', url: 'https://hallenord.test/review' },
		{ text: 'Patient and relentless.', source: 'A promoter in Leipzig' }
	],
	contact: { email: 'bookings@neon-tide.test', phone: '+49 30 1234567', note: 'Weekends from March.' },
	techRider: '2x CDJ-3000, DJM-V10',
	updatedAt: '2026-10-20T00:00:00Z'
};

/** What a promoter's own profile says about them. */
export const PROMOTER_ABOUT: RequesterAbout = {
	promoter: { cities: [{ $type: ADDRESS, locality: 'Leipzig', country: 'DE' }] },
	performer: null,
	venues: []
};

/** `requester`'s request to see press kit `rkey`, waiting unless `status` says otherwise. */
export const kitRequest = (
	rkey: string,
	requester: AccountView,
	overrides: Partial<EpkRequestView & { about: RequesterAbout }> = {}
): EpkRequestView & { about: RequesterAbout } => ({
	uri: `at://${requester.did}/computer.localnetwork.epk.request/${rkey}`,
	requester,
	message: 'Booking a Friday at Halle Nord in March',
	status: 'pending',
	rule: 'review',
	createdAt: '2026-10-25T12:00:00Z',
	decidedAt: null,
	about: PROMOTER_ABOUT,
	...overrides
});

export const kitGrant = (subject: AccountView, via: EpkGrantView['via']): EpkGrantView => ({
	subject,
	via,
	createdAt: '2026-10-26T09:00:00Z'
});

/** `requester` waiting on an answer about press kit `rkey`. */
export const waitingOn = (rkey: string, title: string, requester: AccountView): EpkWaiting => ({
	epk: { rkey, title },
	requester,
	createdAt: '2026-10-25T12:00:00Z'
});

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
