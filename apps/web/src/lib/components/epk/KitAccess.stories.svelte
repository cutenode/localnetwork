<script module lang="ts">
	import { defineMeta } from '@storybook/sveltekit';
	import { light } from '#lib/testing/light.ts';
	import { kitGrant, kitRequest, neonKit, PRESS, PROMOTER } from '#lib/testing/press-kits.ts';
	import { desktop, phone } from '#lib/testing/viewports.ts';
	import KitAccess from './KitAccess.svelte';

	/** Who can see the rest of one of Neon's press kits, for the people who manage it. 1280px dark and 390px light. */
	const { Story } = defineMeta({ title: 'Press kits/Access', component: KitAccess, tags: ['autodocs'] });

	const kit = { epk: neonKit('3kclubs', 'Clubs'), name: 'Neon Tide', editHref: '/@neon.test/press-kits/3kclubs?edit', viewerDid: 'did:plc:neon' };

	const full = {
		...kit,
		requests: [
			kitRequest('3kclubs', PROMOTER),
			kitRequest('3kclubs', PRESS, { message: null, about: { promoter: null, performer: null, venues: [] } }),
			kitRequest('3kclubs', { did: 'did:plc:stranger', handle: 'stranger.test' }, { status: 'declined', decidedAt: '2026-10-27T10:00:00Z' })
		],
		grants: [kitGrant({ did: 'did:plc:venue', handle: 'halle-nord.test' }, 'auto'), kitGrant({ did: 'did:plc:friend', handle: null }, 'invited')]
	};

	const empty = { ...kit, requests: [], grants: [] };

	const custom = { ...empty, epk: neonKit('3kclubs', 'Clubs', { access: { bookedWith: 'auto', following: 'none', promoters: 'review', anyone: 'none' } }) };
</script>

<Story name="Requests and people let in" args={full} globals={desktop} tags={['desktop-only']} />

<Story name="Requests and people let in, phone, light" args={full} globals={phone} beforeEach={light} />

<Story name="Nobody yet" args={empty} globals={desktop} tags={['desktop-only']} />

<Story name="Nobody yet, phone, light" args={empty} globals={phone} beforeEach={light} />

<Story name="Your own mix of rules" args={{ ...custom, form: { success: 'Added @promoter.test.' } }} globals={desktop} tags={['desktop-only']} />

<Story name="Sign in again, phone, light" args={{ ...full, form: { error: 'Sign in again to answer requests', reauth: true } }} globals={phone} beforeEach={light} />
