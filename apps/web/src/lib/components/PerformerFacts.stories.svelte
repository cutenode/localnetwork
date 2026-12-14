<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import { phone } from '#lib/testing/viewports.ts';
	import type { Fee, PerformerSection } from '#lib/types.ts';
	import PerformerFacts from './PerformerFacts.svelte';

	const { Story } = defineMeta({ title: 'Patterns/Performer facts', component: PerformerFacts, tags: ['autodocs'] });

	const profile: PerformerSection = {
		genres: ['techno'],
		setTypes: ['peak', 'closing'],
		travel: { radiusKm: 600, international: true }
	};

	const fees: Fee[] = [
		{ label: 'Club nights', tier: 'established' },
		{ label: 'Festivals', tier: 'headliner' },
		{ tier: 'community' }
	];
</script>

<Story name="Fee levels" args={{ performer: { ...profile, fees } }} />

<Story name="One fee" args={{ performer: { ...profile, fees: [{ tier: 'emerging' }] } }} />

<Story name="No fees" args={{ performer: profile }} />

<Story name="A DJ's performer section" args={{ performer: { setTypes: ['closing'], activeSince: 2016 } }} />

<Story name="Phone, fee levels" args={{ performer: { ...profile, fees } }} globals={phone} />
