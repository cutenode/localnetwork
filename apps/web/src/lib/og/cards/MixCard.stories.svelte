<script module lang="ts">
	import { defineMeta } from '@storybook/sveltekit';
	import { phone } from '#lib/testing/viewports.ts';
	import CardPreview from './CardPreview.svelte';
	import { avatar, longName, ownColors, waveform } from './fixtures.ts';
	import MixCard, { mixLine } from './MixCard.svelte';

	/** The link preview of a mix's tracklist, drawn at 1200×630 and shown here scaled to fit. */
	const { Story } = defineMeta({ title: 'Link previews/Mix', component: MixCard, tags: ['autodocs'] });

	const mix = { title: 'Late Room', performer: 'Neon Tide', line: mixLine(3723, 31), cover: avatar, tracks: 31, waveform };
</script>

<Story name="With a cover" asChild>
	<CardPreview><MixCard {...mix} /></CardPreview>
</Story>

<Story name="No cover or picture" asChild>
	<CardPreview><MixCard {...mix} cover={null} /></CardPreview>
</Story>

<Story name="Long title, one track" asChild>
	<CardPreview><MixCard {...mix} title="Live from the basement of a warehouse at the far end of the harbor, part two" performer={longName} line={mixLine(600, 1)} tracks={1} /></CardPreview>
</Story>

<Story name="On a phone" asChild globals={phone}>
	<CardPreview><MixCard {...mix} /></CardPreview>
</Story>

<Story name="Own colors" asChild>
	<CardPreview><MixCard {...mix} colors={ownColors} /></CardPreview>
</Story>
