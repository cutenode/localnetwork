<script module lang="ts">
	import { defineMeta } from '@storybook/sveltekit';
	import { phone } from '#lib/testing/viewports.ts';
	import ArtistsCard from './ArtistsCard.svelte';
	import CardPreview from './CardPreview.svelte';
	import { artists, longName, rowsInScripts } from './fixtures.ts';

	/** The Artists page's link preview, its artists as one mix's waveform, drawn at 1200×630 and shown here scaled to fit. */
	const { Story } = defineMeta({ title: 'Link previews/Artists', component: ArtistsCard, tags: ['autodocs'] });
</script>

<Story name="The artists" asChild>
	<CardPreview><ArtistsCard {...artists} /></CardPreview>
</Story>

<Story name="Partway through its loop" asChild>
	<CardPreview><ArtistsCard {...artists} frame={18} /></CardPreview>
</Story>

<Story name="Two artists" asChild>
	<CardPreview><ArtistsCard {...artists} rows={artists.rows.slice(0, 2)} /></CardPreview>
</Story>

<Story name="Nothing played yet" asChild>
	<CardPreview><ArtistsCard {...artists} rows={[]} /></CardPreview>
</Story>

<Story name="Other scripts and emoji" asChild>
	<CardPreview><ArtistsCard {...artists} rows={rowsInScripts} /></CardPreview>
</Story>

<Story name="Long names" asChild>
	<CardPreview><ArtistsCard {...artists} rows={artists.rows.map((row) => ({ ...row, name: longName }))} /></CardPreview>
</Story>

<Story name="On a phone" asChild globals={phone}>
	<CardPreview><ArtistsCard {...artists} /></CardPreview>
</Story>
