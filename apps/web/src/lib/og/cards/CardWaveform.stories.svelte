<script module lang="ts">
	import { defineMeta } from '@storybook/sveltekit';
	import { phone } from '#lib/testing/viewports.ts';
	import CardFrame from './CardFrame.svelte';
	import CardPreview from './CardPreview.svelte';
	import CardWaveform from './CardWaveform.svelte';
	import { waveform } from './fixtures.ts';

	/** A mix's waveform at the foot of a card, drawn at 1200×630 and shown here scaled to fit. */
	const { Story } = defineMeta({ title: 'Link previews/Waveform', component: CardWaveform, tags: ['autodocs'] });
</script>

<Story name="A mix's waveform" asChild>
	<CardPreview><CardFrame><CardWaveform {waveform} height={112} /></CardFrame></CardPreview>
</Story>

<Story name="Short" asChild>
	<CardPreview><CardFrame><CardWaveform {waveform} height={48} /></CardFrame></CardPreview>
</Story>

<Story name="On a phone" asChild globals={phone}>
	<CardPreview><CardFrame><CardWaveform {waveform} height={112} /></CardFrame></CardPreview>
</Story>
