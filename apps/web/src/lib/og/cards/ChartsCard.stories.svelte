<script module lang="ts">
	import { defineMeta } from '@storybook/sveltekit';
	import { phone } from '#lib/testing/viewports.ts';
	import CardPreview from './CardPreview.svelte';
	import ChartsCard from './ChartsCard.svelte';
	import { charts, longName, rowsInScripts } from './fixtures.ts';

	/** The charts' link preview, their top three on a podium, drawn at 1200×630 and shown here scaled to fit. */
	const { Story } = defineMeta({ title: 'Link previews/Charts', component: ChartsCard, tags: ['autodocs'] });
</script>

<Story name="The charts" asChild>
	<CardPreview><ChartsCard {...charts} /></CardPreview>
</Story>

<Story name="Partway through its loop" asChild>
	<CardPreview><ChartsCard {...charts} frame={18} /></CardPreview>
</Story>

<Story name="Two tracks" asChild>
	<CardPreview><ChartsCard {...charts} rows={charts.rows.slice(0, 2)} /></CardPreview>
</Story>

<Story name="Nothing played yet" asChild>
	<CardPreview><ChartsCard {...charts} rows={[]} /></CardPreview>
</Story>

<Story name="Other scripts and emoji" asChild>
	<CardPreview><ChartsCard {...charts} rows={rowsInScripts} /></CardPreview>
</Story>

<Story name="Long names" asChild>
	<CardPreview><ChartsCard {...charts} rows={charts.rows.map((row) => ({ ...row, name: longName, note: longName }))} /></CardPreview>
</Story>

<Story name="On a phone" asChild globals={phone}>
	<CardPreview><ChartsCard {...charts} /></CardPreview>
</Story>
