<script module lang="ts">
	import { defineMeta } from '@storybook/sveltekit';
	import { phone } from '#lib/testing/viewports.ts';
	import CardPreview from './CardPreview.svelte';
	import { longName, rowsInScripts, shows } from './fixtures.ts';
	import ShowsCard from './ShowsCard.svelte';

	/** The Shows page's link preview, its next nights as a gig poster's bill, drawn at 1200×630 and shown here scaled to fit. */
	const { Story } = defineMeta({ title: 'Link previews/Shows', component: ShowsCard, tags: ['autodocs'] });
</script>

<Story name="The next shows" asChild>
	<CardPreview><ShowsCard {...shows} /></CardPreview>
</Story>

<Story name="Partway through its loop" asChild>
	<CardPreview><ShowsCard {...shows} frame={18} /></CardPreview>
</Story>

<Story name="One show" asChild>
	<CardPreview><ShowsCard {...shows} rows={shows.rows.slice(0, 1)} /></CardPreview>
</Story>

<Story name="Nothing announced yet" asChild>
	<CardPreview><ShowsCard {...shows} rows={[]} /></CardPreview>
</Story>

<Story name="Other scripts and emoji" asChild>
	<CardPreview><ShowsCard {...shows} rows={rowsInScripts.map((row, i) => ({ ...row, lead: shows.rows[i].lead }))} /></CardPreview>
</Story>

<Story name="Long names" asChild>
	<CardPreview><ShowsCard {...shows} rows={shows.rows.map((row) => ({ ...row, name: longName, note: longName }))} /></CardPreview>
</Story>

<Story name="On a phone" asChild globals={phone}>
	<CardPreview><ShowsCard {...shows} /></CardPreview>
</Story>
