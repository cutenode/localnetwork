import { render } from 'vitest-browser-svelte';
import Page from '../../../routes/djs/+page.svelte';
import { NEON_LISTED, NEON_PAGE, type LinkChecks } from '#lib/testing/link-matrix.ts';
import { PAGE_META } from '#lib/testing/page-meta.ts';

// Search isn't on main: Find DJs (/djs) searches listed DJs.
export default {
	pageType: 'Search',
	render: () =>
		render(Page, {
			params: {},
			data: {
				viewer: null,
				pendingRequests: 0,
				meta: PAGE_META,
				filters: {
					q: '',
					place: '',
					lat: '',
					lng: '',
					radiusKm: 50,
					genres: [],
					formats: [],
					setTypes: [],
					feeTiers: [],
					country: '',
					sort: ''
				},
				placeMissed: false,
				geocoder: true,
				result: {
					items: [{ kind: 'dj', dj: NEON_LISTED }],
					total: 1,
					page: 1,
					pageSize: 24
				}
			},
			form: null
		}),
	links: {
		// Each card is one link named for everything on it, starting with the performer's name.
		'Listed DJs': [{ name: /^Neon/, href: NEON_PAGE }],
		locallibrary: [{ name: 'Get locallibrary', href: '/tools/locallibrary' }]
	}
} satisfies LinkChecks;
