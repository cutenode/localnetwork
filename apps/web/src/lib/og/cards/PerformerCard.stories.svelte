<script module lang="ts">
	import { defineMeta } from '@storybook/sveltekit';
	import { phone } from '#lib/testing/viewports.ts';
	import CardPreview from './CardPreview.svelte';
	import { lightColors, longName, nextGig, ownColors, performer, scripts, waveform } from './fixtures.ts';
	import PerformerCard from './PerformerCard.svelte';

	/** The link preview of a performer's pages, drawn at 1200×630 and shown here scaled to fit. */
	const { Story } = defineMeta({ title: 'Link previews/Performer', component: PerformerCard, tags: ['autodocs'] });
</script>

<Story name="With a picture" asChild>
	<CardPreview><PerformerCard {...performer} /></CardPreview>
</Story>

<Story name="No picture, no genres" asChild>
	<CardPreview><PerformerCard {...performer} avatar={null} tags={[]} /></CardPreview>
</Story>

<Story name="Long name" asChild>
	<CardPreview><PerformerCard {...performer} name={longName} kind="Collective / crew" avatar={null} /></CardPreview>
</Story>

<Story name="Other scripts and emoji" asChild>
	<div style="display: flex; flex-direction: column; gap: 16px;">
		{#each Object.values(scripts) as name (name)}
			<CardPreview><PerformerCard {...performer} {name} /></CardPreview>
		{/each}
	</div>
</Story>

<Story name="Next gig and latest mix" asChild>
	<CardPreview><PerformerCard {...performer} {nextGig} {waveform} /></CardPreview>
</Story>

<Story name="Next gig, long name, no picture" asChild>
	<CardPreview><PerformerCard {...performer} name={longName} avatar={null} nextGig={{ night: 'Sat 14 Nov', place: longName }} /></CardPreview>
</Story>

<Story name="Unclaimed DJ" asChild>
	<CardPreview><PerformerCard name="Mira Okonkwo" kind="DJ · Not on Local Network yet" city="" tags={['SoundCloud', 'Instagram']} avatar={null} /></CardPreview>
</Story>

<Story name="On a phone" asChild globals={phone}>
	<CardPreview><PerformerCard {...performer} /></CardPreview>
</Story>

<Story name="Own colors" asChild>
	<CardPreview><PerformerCard {...performer} colors={ownColors} /></CardPreview>
</Story>

<Story name="Light colors, darkened to read" asChild>
	<CardPreview><PerformerCard {...performer} colors={lightColors} /></CardPreview>
</Story>
