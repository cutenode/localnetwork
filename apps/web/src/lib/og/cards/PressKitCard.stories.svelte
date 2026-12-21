<script module lang="ts">
	import { defineMeta } from '@storybook/sveltekit';
	import { phone } from '#lib/testing/viewports.ts';
	import CardPreview from './CardPreview.svelte';
	import { longName, ownColors, performer, photo } from './fixtures.ts';
	import PressKitCard from './PressKitCard.svelte';

	/** The link preview of a press kit, drawn at 1200×630 and shown here scaled to fit. */
	const { Story } = defineMeta({ title: 'Link previews/Press kit', component: PressKitCard, tags: ['autodocs'] });

	const headline = 'Rolling techno for late rooms, from warm-up to close';
</script>

<Story name="With a press photo" asChild>
	<CardPreview><PressKitCard {performer} {headline} {photo} /></CardPreview>
</Story>

<Story name="No headline, long name" asChild>
	<CardPreview><PressKitCard performer={{ ...performer, name: longName }} headline={null} {photo} /></CardPreview>
</Story>

<Story name="No photo" asChild>
	<CardPreview><PressKitCard {performer} {headline} photo={null} /></CardPreview>
</Story>

<Story name="On a phone" asChild globals={phone}>
	<CardPreview><PressKitCard {performer} {headline} {photo} /></CardPreview>
</Story>

<Story name="Own colors" asChild>
	<CardPreview><PressKitCard performer={{ ...performer, colors: ownColors }} {headline} {photo} /></CardPreview>
</Story>
