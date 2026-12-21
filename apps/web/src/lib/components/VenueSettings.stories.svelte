<script module lang="ts">
	import { defineMeta } from '@storybook/sveltekit';
	import { phone } from '#lib/testing/viewports.ts';
	import VenueSettings from './VenueSettings.svelte';

	/** A venue's settings: its name and address, how events naming it show, and who it blocks. */
	const { Story } = defineMeta({ title: 'Patterns/Venue settings', component: VenueSettings, tags: ['autodocs'] });

	const place = { name: 'Tresor', address: { country: 'DE', locality: 'Berlin', street: 'Köpenicker Str. 70' } };

	const owner = { edit: true, block: true };

	const blocks = [
		{ rkey: '3a', kind: 'party', name: 'Night Shift' },
		{ rkey: '3b', kind: 'profile', name: '@dj.test' },
		{ rkey: '3c', kind: 'act', name: 'Crew' }
	];
</script>

<Story name="Owner, nobody blocked" args={{ place, approval: 'open', nightEnds: '06:00', can: owner, blocks: [] }} />

<Story name="Owner, with blocks" args={{ place, approval: 'approval', nightEnds: '04:30', can: owner, blocks }} />

<Story name="Blocks only" args={{ place, approval: 'open', nightEnds: '06:00', can: { edit: false, block: true }, blocks }} />

<Story name="Block refused" args={{ place, approval: 'open', nightEnds: '06:00', can: owner, blocks: [], values: { kind: 'profile', name: 'nobody.test' } }} />

<Story name="Phone, with blocks" args={{ place, approval: 'approval', nightEnds: '06:00', can: owner, blocks }} globals={phone} />
