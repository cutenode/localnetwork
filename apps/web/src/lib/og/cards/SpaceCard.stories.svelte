<script module lang="ts">
	import { defineMeta } from '@storybook/sveltekit';
	import { phone } from '#lib/testing/viewports.ts';
	import CardPreview from './CardPreview.svelte';
	import { longName, ownColors, party, scripts, venue } from './fixtures.ts';
	import SpaceCard from './SpaceCard.svelte';

	/** The link preview of a venue or a party, drawn at 1200×630 and shown here scaled to fit. */
	const { Story } = defineMeta({ title: 'Link previews/Venue and party', component: SpaceCard, tags: ['autodocs'] });
</script>

<Story name="A venue and its next nights" asChild>
	<CardPreview><SpaceCard {...venue} /></CardPreview>
</Story>

<Story name="A party and its next nights" asChild>
	<CardPreview><SpaceCard {...party} /></CardPreview>
</Story>

<Story name="Nothing coming up, no picture" asChild>
	<CardPreview><SpaceCard {...party} picture={null} nights={[]} /></CardPreview>
</Story>

<Story name="Long name and address" asChild>
	<CardPreview><SpaceCard {...venue} name={longName} place="Am Wriezener Bahnhof, Hinterhof links, Friedrichshain-Kreuzberg, Berlin, Germany" /></CardPreview>
</Story>

<Story name="Other scripts and emoji" asChild>
	<div style="display: flex; flex-direction: column; gap: 16px;">
		{#each Object.values(scripts) as name (name)}
			<CardPreview><SpaceCard {...venue} {name} /></CardPreview>
		{/each}
	</div>
</Story>

<Story name="On a phone" asChild globals={phone}>
	<CardPreview><SpaceCard {...venue} /></CardPreview>
</Story>

<Story name="Own colors" asChild>
	<CardPreview><SpaceCard {...venue} colors={ownColors} /></CardPreview>
</Story>
