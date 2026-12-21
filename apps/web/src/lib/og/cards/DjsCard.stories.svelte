<script module lang="ts">
	import { defineMeta } from '@storybook/sveltekit';
	import { phone } from '#lib/testing/viewports.ts';
	import CardPreview from './CardPreview.svelte';
	import DjsCard from './DjsCard.svelte';
	import { djs, longName, rowsInScripts } from './fixtures.ts';

	/** Find DJs' link preview, its cities as blips on a radar scope, drawn at 1200×630 and shown here scaled to fit. */
	const { Story } = defineMeta({ title: 'Link previews/Find DJs', component: DjsCard, tags: ['autodocs'] });
</script>

<Story name="Cities with the most DJs" asChild>
	<CardPreview><DjsCard {...djs} /></CardPreview>
</Story>

<Story name="Partway through its loop" asChild>
	<CardPreview><DjsCard {...djs} frame={18} /></CardPreview>
</Story>

<Story name="Two cities" asChild>
	<CardPreview><DjsCard {...djs} rows={djs.rows.slice(0, 2)} /></CardPreview>
</Story>

<Story name="Nobody listed yet" asChild>
	<CardPreview><DjsCard {...djs} rows={[]} /></CardPreview>
</Story>

<Story name="Other scripts and emoji" asChild>
	<CardPreview><DjsCard {...djs} rows={rowsInScripts} /></CardPreview>
</Story>

<Story name="Long names" asChild>
	<CardPreview><DjsCard {...djs} rows={djs.rows.map((row) => ({ ...row, name: longName }))} /></CardPreview>
</Story>

<Story name="On a phone" asChild globals={phone}>
	<CardPreview><DjsCard {...djs} /></CardPreview>
</Story>
