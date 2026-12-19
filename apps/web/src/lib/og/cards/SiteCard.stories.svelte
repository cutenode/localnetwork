<script module lang="ts">
	import { defineMeta } from '@storybook/sveltekit';
	import { phone } from '#lib/testing/viewports.ts';
	import CardPreview from './CardPreview.svelte';
	import { listed } from './fixtures.ts';
	import SiteCard from './SiteCard.svelte';

	/** The link preview of the site's own pages, drawn at 1200×630 and shown here scaled to fit. */
	const { Story } = defineMeta({ title: 'Link previews/Site', component: SiteCard, tags: ['autodocs'] });
</script>

<Story name="Site" asChild>
	<CardPreview><SiteCard {listed} /></CardPreview>
</Story>

<Story name="Without the directory" asChild>
	<CardPreview><SiteCard listed={null} /></CardPreview>
</Story>

<Story name="On a phone" asChild globals={phone}>
	<CardPreview><SiteCard {listed} /></CardPreview>
</Story>
