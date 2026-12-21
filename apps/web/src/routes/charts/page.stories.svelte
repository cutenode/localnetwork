<script module lang="ts">
	import { defineMeta } from '@storybook/sveltekit';
	import { charts } from '#lib/components/supports/fixtures.ts';
	import { PAGE_META } from '#lib/testing/page-meta.ts';
	import { phone } from '#lib/testing/viewports.ts';
	import Layout from '../+layout.svelte';
	import ChartsPage from './+page.svelte';
	import { page } from '$app/state';

	/** The live Charts page in the real layout: its title with the description under it, over the charts. */
	const { Story } = defineMeta({
		title: 'Pages/Charts',
		parameters: { layout: 'fullscreen' },
		beforeEach() {
			page.url = new URL('https://localnetwork.computer/charts');
		}
	});

	const layout = { viewer: null, pendingRequests: 0, meta: PAGE_META };

	const data = {
		...layout,
		filters: { month: null, place: '', query: { since: '2026-10-09' } },
		months: ['2026-11', '2026-10'],
		charts: Promise.resolve(charts)
	};
</script>

{#snippet chartsPage()}
	<Layout data={layout} params={{}}><ChartsPage {data} params={{}} form={null} /></Layout>
{/snippet}

<Story name="Charts" asChild>{@render chartsPage()}</Story>

<Story name="Charts on a phone" asChild globals={phone}>{@render chartsPage()}</Story>
