<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import { PAGE_META } from '#lib/testing/page-meta.ts';
	import { neonProfile } from '#lib/testing/profiles.ts';
	import { phone } from '#lib/testing/viewports.ts';
	import Layout from '../+layout.svelte';
	import type { PageData } from './$types';
	import DjsPage from './+page.svelte';

	/** The live Find DJs page in the real layout: its title with the description under it, over the filters and results. */
	const { Story } = defineMeta({
		title: 'Pages/Find DJs',
		parameters: { layout: 'fullscreen', sveltekit_experimental: { state: { page: { url: new URL('https://localnetwork.computer/djs') } } } }
	});

	const layout = { viewer: null, pendingRequests: 0, meta: PAGE_META };

	const filters: PageData['filters'] = {
		q: '',
		place: '',
		lat: '',
		lng: '',
		radiusKm: 50,
		genres: [],
		kinds: [],
		formats: [],
		setTypes: [],
		feeTiers: [],
		country: '',
		sort: '',
		unclaimed: false
	};

	const data: PageData = {
		...layout,
		filters,
		placeMissed: false,
		geocoder: true,
		result: { items: [{ kind: 'dj', dj: { profile: neonProfile({}), handle: 'neon.test', genres: ['techno'] } }], total: 1, page: 1, pageSize: 24 }
	};
</script>

{#snippet djsPage()}
	<Layout data={layout} params={{}}><DjsPage {data} params={{}} form={null} /></Layout>
{/snippet}

<Story name="Find DJs" asChild>{@render djsPage()}</Story>

<Story name="Find DJs on a phone" asChild globals={phone}>{@render djsPage()}</Story>
