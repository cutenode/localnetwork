<script module lang="ts">
	import { defineMeta } from '@storybook/sveltekit';
	import { COLS, lookOf, type Paint, ramp } from '../pixels.ts';
	import CardFrame from './CardFrame.svelte';
	import CardPreview from './CardPreview.svelte';
	import PixelField from './PixelField.svelte';

	/** A card's generated backdrop on its grid, drawn at 1200×630 and shown here scaled to fit. */
	const { Story } = defineMeta({ title: 'Link previews/Pixel field', component: PixelField, tags: ['autodocs'] });

	const { ground, colors } = lookOf('Neon Tide');

	/** Two colors fading in from the right, as strength alone draws them. */
	const fade: Paint = (x, y) => [y % 2 ? colors[0] : colors[1], ramp(x, 0, COLS)];
</script>

{#snippet backdrop()}<PixelField paint={fade} {ground} />{/snippet}

<Story name="A fade, over the footer" asChild>
	<CardPreview><CardFrame background={backdrop}><div></div></CardFrame></CardPreview>
</Story>
