<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import { phone } from '#lib/testing/viewports.ts';
	import type { VenuePlaces } from '#lib/venues.ts';
	import VenuePlaceSuggestions from './VenuePlaceSuggestions.svelte';

	const { Story } = defineMeta({ title: 'Staff/Venue places', component: VenuePlaceSuggestions, tags: ['autodocs'] });

	const venues: VenuePlaces[] = [
		{
			space: 'at:space/did:plc:root/computer.localnetwork.space.venue/3elsewhere',
			name: 'Elsewhere',
			locality: 'New York',
			country: 'US',
			places: [
				{ osm: 'W279780209', name: 'Elsewhere', street: '599 Johnson Avenue', locality: 'Brooklyn', country: 'US' },
				{ osm: 'N11102351594', name: 'Elsewhere', street: '101 West Worthington Avenue', locality: 'Charlotte', country: 'US' }
			]
		},
		{
			space: 'at:space/did:plc:root/computer.localnetwork.space.venue/3tresor',
			name: 'Tresor',
			locality: 'Berlin',
			country: 'DE',
			places: [{ osm: 'W25915045', name: 'Tresor', street: 'Köpenicker Straße 70', locality: 'Berlin', country: 'DE' }]
		}
	];
</script>

<Story name="Places to check" args={{ venues }} />

<Story name="Places to check on a phone" args={{ venues }} globals={phone} />

<Story name="Nothing to check" args={{ venues: [] }} />
