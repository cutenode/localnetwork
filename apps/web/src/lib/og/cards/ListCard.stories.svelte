<script module lang="ts">
	import { defineMeta } from '@storybook/sveltekit';
	import { phone } from '#lib/testing/viewports.ts';
	import CardPreview from './CardPreview.svelte';
	import { charts, djs, longName, rowsInScripts, shows } from './fixtures.ts';
	import ListCard from './ListCard.svelte';

	/** The link preview of a list page (the charts, Find DJs, Shows, Artists), drawn at 1200×630 and shown here scaled to fit. */
	const { Story } = defineMeta({ title: 'Link previews/List', component: ListCard, tags: ['autodocs'] });
</script>

<Story name="The charts" asChild>
	<CardPreview><ListCard {...charts} /></CardPreview>
</Story>

<Story name="The next shows" asChild>
	<CardPreview><ListCard {...shows} /></CardPreview>
</Story>

<Story name="Cities with the most DJs" asChild>
	<CardPreview><ListCard {...djs} /></CardPreview>
</Story>

<Story name="Nothing listed yet" asChild>
	<CardPreview><ListCard {...shows} rows={[]} /></CardPreview>
</Story>

<Story name="Other scripts and emoji" asChild>
	<CardPreview><ListCard {...charts} rows={rowsInScripts} /></CardPreview>
</Story>

<Story name="Long names" asChild>
	<CardPreview><ListCard {...shows} rows={shows.rows.map((row) => ({ ...row, name: longName, note: longName }))} /></CardPreview>
</Story>

<Story name="On a phone" asChild globals={phone}>
	<CardPreview><ListCard {...charts} /></CardPreview>
</Story>
