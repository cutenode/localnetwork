import { render } from 'vitest-browser-svelte';
import { DEMO_PROFILE } from '../../../../scripts/seed-data.ts';
import Page from '../../../routes/@[handle]/+page.svelte';
import { MIX, NEON, NEON_DJ, PAT, SET_ARTIST, SET_PAGE, type LinkChecks } from '#lib/testing/link-matrix.ts';
import { emWidth } from '#lib/og/fit.ts';
import { PAGE_META } from '#lib/testing/page-meta.ts';

const SETS = 'Their sets';

const ARTISTS = 'Artists in their sets';

const KITS = 'Their press kits';

/** Neon's one published press kit, as the profile's Press kits tab lists it. */
const KIT = {
	uri: 'at://did:plc:root/computer.localnetwork.epk/3kclubs',
	href: `/@${NEON.handle}/press-kits/3kclubs`,
	title: 'Clubs',
	access: 'Promoters ask, you decide',
	updatedAt: '2026-10-20T12:00:00Z'
};

const INQUIRY = 'Send an inquiry';

const MIXES = 'Their mixes';

const LOCALLIBRARY = 'locallibrary';

export default {
	pageType: 'Profile',
	// The page shows one tab at a time, so each row's profile has only the section its links are in, which then shows
	// under its heading: their sets, mixes or press kits. Only a listed DJ takes inquiries, and only from someone
	// signed in. A DJ with no published stats still links locallibrary.
	render: (row) =>
		render(Page, {
			params: { handle: NEON.handle },
			data: {
				viewer: row === INQUIRY ? PAT : null,
				pendingRequests: 0,
				profile: {
					did: NEON.did,
					uri: `at://${NEON.did}/computer.localnetwork.profile/self`,
					cid: 'bafyprofile',
					record: {
						basics: { name: DEMO_PROFILE.basics.name },
						...(row === MIXES && { performer: { mixes: [MIX] } }),
						...(row === LOCALLIBRARY && { performer: {} }),
						createdAt: '2026-01-01T00:00:00Z',
						updatedAt: '2026-01-01T00:00:00Z'
					},
					avatarUrl: null
				},
				name: DEMO_PROFILE.basics.name,
				nameEm: emWidth(DEMO_PROFILE.basics.name),
				pronouns: null,
				account: NEON,
				bookable: row === INQUIRY,
				meta: PAGE_META,
				dj: Promise.resolve(
					row === KITS || row === MIXES || row === LOCALLIBRARY ? [] : [{ ...NEON_DJ, profile: null }]
				),
				sets: undefined,
				pressKits: Promise.resolve(row === KITS ? [KIT] : []),
				shows: Promise.resolve([]),
				follow: undefined,
				saved: null,
				Editor: null
			},
			form: null
		}),
	links: {
		[SETS]: [{ ...SET_PAGE, within: 'Sets' }],
		[ARTISTS]: [{ ...SET_ARTIST, within: 'Sets' }],
		[KITS]: [{ name: /^Clubs/, href: KIT.href, within: 'Press kits' }],
		[MIXES]: [{ name: 'Tracklist', href: `/@${NEON.handle}/mixes/1`, within: 'Mixes' }],
		[LOCALLIBRARY]: [{ name: 'Get locallibrary', href: '/tools/locallibrary' }],
		[INQUIRY]: [
			{
				name: 'Send inquiry',
				href: `/dashboard/bookings/new?performer=${encodeURIComponent(`at://${NEON.did}/computer.localnetwork.profile/self`)}`
			}
		]
	}
} satisfies LinkChecks;
