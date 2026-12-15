<script module lang="ts">
	import { ADDRESS } from '#lib/places.ts';
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import type { RequesterAbout } from '#lib/epk.ts';
	import { phone } from '#lib/testing/viewports.ts';
	import RequesterFacts from './RequesterFacts.svelte';

	const { Story } = defineMeta({ title: 'Press kits/Requester facts', component: RequesterFacts, tags: ['autodocs'] });

	const nobody: RequesterAbout = { promoter: null, performer: null, venues: [] };

	const promoter: RequesterAbout = {
		...nobody,
		promoter: { cities: [{ $type: ADDRESS, locality: 'Brooklyn', region: 'New York', country: 'US' }, { $type: ADDRESS, locality: 'Philadelphia', country: 'US' }] }
	};

	const venueOwner: RequesterAbout = {
		...nobody,
		venues: [
			{ name: 'Elsewhere', locality: 'Brooklyn', role: 'owner' },
			{ name: 'Nowadays', locality: 'Ridgewood', role: 'booker' }
		]
	};

	const everything: RequesterAbout = {
		promoter: promoter.promoter,
		performer: { genres: ['dubstep', 'riddim', 'baile funk', 'jungle'] },
		venues: venueOwner.venues
	};
</script>

<Story name="Promoter" args={{ about: promoter }} />

<Story name="Venue owner" args={{ about: venueOwner }} />

<Story name="Promoter, DJ and venues" args={{ about: everything }} />

<Story name="Promoter, DJ and venues on a phone" args={{ about: everything }} globals={phone} />

<!-- With nothing known about the requester it draws nothing, so a frame shows that empty result and gives its
     screenshot something to hold. -->
<Story name="Neither" args={{ about: nobody }}>
	{#snippet template(args)}<div class="min-h-16 border border-dashed border-line"><RequesterFacts {...args} /></div>{/snippet}
</Story>
