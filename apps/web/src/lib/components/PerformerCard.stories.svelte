<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import type { PerformerSummary } from '#lib/performers.ts';
	import { phone } from '#lib/testing/viewports.ts';
	import PerformerCard from './PerformerCard.svelte';

	const { Story } = defineMeta({ title: 'Patterns/Performer card', component: PerformerCard, tags: ['autodocs'] });

	const full: PerformerSummary = {
		uri: 'at://did:plc:saffron/computer.localnetwork.profile/self',
		href: '/@saffron.test',
		name: 'Saffron Social',
		avatarUrl: null,
		kind: 'Solo DJ',
		place: 'Berlin, DE',
		distanceKm: 3.2,
		tagline: 'Disco, boogie, and edits for daytime dancers',
		genres: ['disco', 'boogie', 'edits', 'nu-disco'],
		fee: 'Emerging',
		inquiries: true
	};

	const dj: PerformerSummary = {
		uri: 'at://did:plc:neon/computer.localnetwork.profile/self',
		href: '/@neon.test',
		name: 'Neon',
		avatarUrl: null,
		kind: 'Solo DJ',
		place: null,
		distanceKm: null,
		genres: ['Techno', 'Ambient'],
		fee: '',
		inquiries: false
	};
</script>

<Story name="A listed DJ" args={{ performer: full }} />

<Story name="A listed DJ with only what they filled in" args={{ performer: dj }} />

<Story name="Phone, a listed DJ" args={{ performer: full }} globals={phone} />
