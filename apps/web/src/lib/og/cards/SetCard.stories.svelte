<script module lang="ts">
	import { defineMeta } from '@storybook/sveltekit';
	import { phone } from '#lib/testing/viewports.ts';
	import CardPreview from './CardPreview.svelte';
	import { longName, ownColors, scripts, set } from './fixtures.ts';
	import SetCard from './SetCard.svelte';

	/** The link preview of a DJ's set, drawn at 1200×630 and shown here scaled to fit. */
	const { Story } = defineMeta({ title: 'Link previews/Set', component: SetCard, tags: ['autodocs'] });
</script>

<Story name="Tracks and a place" asChild>
	<CardPreview><SetCard {...set} /></CardPreview>
</Story>

<Story name="No picture, place or named tracks" asChild>
	<CardPreview><SetCard {...set} title="Untitled set" avatar={null} place={null} count={1} tracks={[]} /></CardPreview>
</Story>

<Story name="Long title and name" asChild>
	<CardPreview><SetCard {...set} title={longName} dj={longName} /></CardPreview>
</Story>

<Story name="Other scripts and emoji" asChild>
	<div style="display: flex; flex-direction: column; gap: 16px;">
		{#each Object.values(scripts) as title (title)}
			<CardPreview><SetCard {...set} {title} /></CardPreview>
		{/each}
	</div>
</Story>

<Story name="On a phone" asChild globals={phone}>
	<CardPreview><SetCard {...set} /></CardPreview>
</Story>

<Story name="Own colors" asChild>
	<CardPreview><SetCard {...set} colors={ownColors} /></CardPreview>
</Story>
