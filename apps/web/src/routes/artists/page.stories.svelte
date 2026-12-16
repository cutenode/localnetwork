<script module lang="ts">
	import { defineMeta } from '@storybook/sveltekit';
	import { supportedArtists } from '#lib/components/supports/fixtures.ts';
	import { PAGE_META } from '#lib/testing/page-meta.ts';
	import { phone } from '#lib/testing/viewports.ts';
	import Layout from '../+layout.svelte';
	import ArtistsPage from './+page.svelte';
	import { page } from '$app/state';

	/** The live Who played my track? page in the real layout: its title with the description under it, over a search. */
	const { Story } = defineMeta({
		title: 'Pages/Artists',
		parameters: { layout: 'fullscreen' },
		beforeEach() {
			page.url = new URL('https://localnetwork.computer/artists?q=night');
		}
	});

	const layout = { viewer: null, pendingRequests: 0, meta: PAGE_META };

	const data = { ...layout, q: 'night', artists: Promise.resolve(supportedArtists) };
</script>

{#snippet artistsPage()}
	<Layout data={layout} params={{}}><ArtistsPage {data} params={{}} form={null} /></Layout>
{/snippet}

<Story name="Artist search" asChild>{@render artistsPage()}</Story>

<Story name="Artist search on a phone" asChild globals={phone}>{@render artistsPage()}</Story>
