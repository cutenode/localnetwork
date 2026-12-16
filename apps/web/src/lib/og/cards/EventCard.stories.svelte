<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import { phone } from '#lib/testing/viewports.ts';
	import CardPreview from './CardPreview.svelte';
	import EventCard from './EventCard.svelte';
	import { event, longName, scripts } from './fixtures.ts';

	/** The link preview of a party's event, drawn at 1200×630 and shown here scaled to fit. */
	const { Story } = defineMeta({ title: 'Link previews/Event', component: EventCard, tags: ['autodocs'] });
</script>

<Story name="Its lineup with pictures" asChild>
	<CardPreview><EventCard {...event} /></CardPreview>
</Story>

<Story name="Cancelled, with two on the lineup" asChild>
	<CardPreview><EventCard {...event} cancelled lineup={event.lineup.slice(0, 2)} /></CardPreview>
</Story>

<Story name="No lineup or place" asChild>
	<CardPreview><EventCard {...event} place={null} lineup={[]} /></CardPreview>
</Story>

<Story name="Long name" asChild>
	<CardPreview><EventCard {...event} name={longName} party={longName} /></CardPreview>
</Story>

<Story name="Other scripts and emoji" asChild>
	<div style="display: flex; flex-direction: column; gap: 16px;">
		{#each Object.values(scripts) as name (name)}
			<CardPreview><EventCard {...event} {name} /></CardPreview>
		{/each}
	</div>
</Story>

<Story name="On a phone" asChild globals={phone}>
	<CardPreview><EventCard {...event} /></CardPreview>
</Story>
