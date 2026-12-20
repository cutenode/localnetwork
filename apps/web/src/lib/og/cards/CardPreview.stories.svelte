<script module lang="ts">
	import { defineMeta } from '@storybook/sveltekit';
	import { phone } from '#lib/testing/viewports.ts';
	import CardPreview from './CardPreview.svelte';
	import { performer } from './fixtures.ts';
	import PerformerCard from './PerformerCard.svelte';

	/** A card scaled to the width it's given, as a chat app shows a link preview. */
	const { Story } = defineMeta({ title: 'Link previews/Preview', component: CardPreview, tags: ['autodocs'] });
</script>

<Story name="At full size" asChild>
	<CardPreview><PerformerCard {...performer} /></CardPreview>
</Story>

<Story name="In a narrow column" asChild>
	<div style="width: 320px;"><CardPreview><PerformerCard {...performer} /></CardPreview></div>
</Story>

<Story name="On a phone" asChild globals={phone}>
	<CardPreview><PerformerCard {...performer} /></CardPreview>
</Story>
