<script module lang="ts">
	import { defineMeta } from '@storybook/sveltekit';
	import { listedEvent } from '#lib/testing/listed-events.ts';
	import { PAGE_META } from '#lib/testing/page-meta.ts';
	import { phone } from '#lib/testing/viewports.ts';
	import Layout from '../+layout.svelte';
	import ShowsPage from './+page.svelte';
	import { page } from '$app/state';

	/**
	 * The live Shows page in the real layout: its title with the description under it, over the shows near Berlin, and
	 * with a party's events left out because they can't be read right now.
	 */
	const { Story } = defineMeta({
		title: 'Pages/Shows',
		parameters: { layout: 'fullscreen' },
		beforeEach() {
			page.url = new URL('https://localnetwork.computer/shows');
		}
	});

	const layout = { viewer: null, pendingRequests: 0, meta: PAGE_META };

	const items = [listedEvent('3lzwinter'), listedEvent('3lzclosing', { name: 'Closing Party', startsAt: '2026-12-12T23:00:00+01:00', endsAt: '2026-12-13T08:00:00+01:00', confirmed: true })];

	const data = {
		...layout,
		following: false,
		place: { place: 'Berlin, Germany', lat: 52.52, lng: 13.405, radiusKm: 25 },
		// The radii the server offers (RADII in lib/server/shows-place.ts, which the browser can't import).
		radii: [10, 25, 50, 100, 250] as const,
		geocoder: true,
		shows: Promise.resolve({ items })
	};

	const unreadable = { ...data, shows: Promise.resolve({ items, unreadable: { names: ['Night Shift'], others: 0 } }) };
</script>

{#snippet showsPage(shown = data)}
	<Layout data={layout} params={{}}><ShowsPage data={shown} params={{}} form={null} /></Layout>
{/snippet}

<Story name="Shows" asChild>{@render showsPage()}</Story>

<Story name="Shows on a phone" asChild globals={phone}>{@render showsPage()}</Story>

<Story name="Some events unreadable" asChild>{@render showsPage(unreadable)}</Story>

<Story name="Some events unreadable on a phone" asChild globals={phone}>{@render showsPage(unreadable)}</Story>
