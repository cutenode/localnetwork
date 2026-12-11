import { render } from 'vitest-browser-svelte';
import Page from '../../../routes/+page.svelte';
import { djSummary } from '#lib/performers.ts';
import { NEON_LISTED, NEON_PAGE, type LinkChecks } from '#lib/testing/link-matrix.ts';
import { PAGE_META } from '#lib/testing/page-meta.ts';

const berlin = { place: 'Berlin', lat: 52.52, lng: 13.405, radiusKm: 50 };

// The home page with the socialHome flag on, signed out, with a place picked and Neon playing there.
export default {
	pageType: 'Home',
	render: () =>
		render(Page, {
			params: {},
			data: {
				social: true,
				viewer: null,
				pendingRequests: 0,
				meta: PAGE_META,
				geocoder: false,
				picked: berlin,
				network: null,
				area: Promise.resolve({
					place: berlin,
					shows: [],
					djs: [
						{
							uri: NEON_LISTED.profile.uri,
							performer: djSummary(NEON_LISTED),
							follow: null,
							mix: { title: 'Tidal Hours', href: `${NEON_PAGE}/mixes/1` }
						}
					]
				}),
				tracks: Promise.resolve([])
			},
			form: null
		}),
	links: {
		'DJs and mixes from your area': [
			{ name: 'Neon', href: NEON_PAGE, within: "Who's playing near Berlin" },
			{ name: /^Tidal Hours/, href: `${NEON_PAGE}/mixes/1` }
		],
		'For promoters': [{ name: 'Local Network for promoters', href: '/for/promoters' }]
	}
} satisfies LinkChecks;
