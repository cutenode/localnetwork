<script module lang="ts">
	import { defineMeta } from '@storybook/sveltekit';
	import { performer } from '#lib/og/cards/fixtures.ts';
	import PerformerCard from '#lib/og/cards/PerformerCard.svelte';
	import type { CardColors } from '#lib/types.ts';
	import { phone } from '#lib/testing/viewports.ts';
	import CardColorsField from './CardColorsField.page-only.svelte';

	/** The card colors picker in a create or edit menu, with the card it draws. */
	const { Story } = defineMeta({ title: 'Patterns/Card colors', component: CardColorsField, tags: ['autodocs'] });
</script>

{#snippet preview(colors: CardColors | null)}<PerformerCard {...performer} {colors} />{/snippet}

<Story name="From its name" asChild>
	<div class="max-w-2xl"><CardColorsField name={performer.name} {preview} /></div>
</Story>

<Story name="Picked" asChild>
	<div class="max-w-2xl"><CardColorsField name={performer.name} saved={{ background: '#0b2a3c', accent: '#ff8c1e' }} {preview} /></div>
</Story>

<Story name="Adjusted" asChild>
	<div class="max-w-2xl"><CardColorsField name={performer.name} saved={{ background: '#f4e4c8', accent: '#f0dc28' }} {preview} /></div>
</Story>

<Story name="Phone" globals={phone} asChild>
	<CardColorsField name={performer.name} saved={{ background: '#0b2a3c', accent: '#ff8c1e' }} {preview} />
</Story>
