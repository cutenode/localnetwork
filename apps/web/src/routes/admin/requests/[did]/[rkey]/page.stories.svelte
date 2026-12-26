<script module lang="ts">
	import { ADDRESS } from '#lib/places.ts';
	import { defineMeta } from '@storybook/sveltekit';
	import { ada, request } from '#lib/testing/requests.ts';
	import { light } from '#lib/testing/light.ts';
	import { desktop, phone } from '#lib/testing/viewports.ts';
	import ReviewPage from './+page.svelte';

	/** The staff review of a request to list a DJ whose profile changed since they asked. */
	const { Story } = defineMeta({ title: 'Patterns/Request review' });

	const data = {
		viewer: ada,
		pendingRequests: 1,
		request: request('list'),
		listing: {
			profile: {
				did: 'did:plc:neon',
				uri: 'at://did:plc:neon/computer.localnetwork.profile/self',
				cid: 'bafynow',
				record: {
					basics: { name: 'Neon Tide', location: { $type: ADDRESS, locality: 'Berlin', country: 'DE' } },
					performer: { tagline: 'Two decks, all night', genres: ['techno', 'electro'] },
					createdAt: '2026-10-30T00:00:00Z',
					updatedAt: '2026-10-30T00:00:00Z'
				},
				avatarUrl: null
			},
			changed: true,
			listed: false
		},
		decided: null,
		history: [],
		trail: [],
		verification: null
	};

	/** A claim on a DJ a lineup named, with the links the host gave them for staff to check. */
	const djClaim = {
		...data,
		listing: null,
		request: request('claim', {
			performer: {
				name: 'DJ Ada',
				path: '/dj/3kada22222222/dj-ada',
				links: [
					{ kind: 'soundcloud', url: 'https://soundcloud.com/ada' },
					{ kind: 'instagram', url: 'https://instagram.com/ada.wav' }
				],
				claimedBy: null
			},
			record: {
				kind: 'claim',
				performer: 'at://did:plc:root/computer.localnetwork.performer.unclaimed/3kada22222222',
				claim: { relationship: 'self', evidence: 'My SoundCloud bio says localnetwork @neon.test' },
				createdAt: '2026-10-01T00:00:00Z'
			}
		})
	};
</script>

<Story name="A DJ to list, changed since" asChild><ReviewPage {data} params={{ did: 'did:plc:dj', rkey: '3klist' }} form={null} /></Story>

<Story name="A DJ to list, changed since, on a phone" asChild globals={phone}><ReviewPage {data} params={{ did: 'did:plc:dj', rkey: '3klist' }} form={null} /></Story>

<Story name="Claim on a DJ not on Local Network" asChild globals={desktop} tags={['desktop-only']}><ReviewPage data={djClaim} params={{ did: 'did:plc:dj', rkey: '3kclaim' }} form={null} /></Story>

<Story name="Claim on a DJ not on Local Network, light" asChild globals={desktop} tags={['desktop-only']} beforeEach={light}><ReviewPage data={djClaim} params={{ did: 'did:plc:dj', rkey: '3kclaim' }} form={null} /></Story>

<Story name="Claim on a DJ not on Local Network, phone" asChild globals={phone}><ReviewPage data={djClaim} params={{ did: 'did:plc:dj', rkey: '3kclaim' }} form={null} /></Story>

<Story name="Claim on a DJ not on Local Network, phone, light" asChild globals={phone} beforeEach={light}><ReviewPage data={djClaim} params={{ did: 'did:plc:dj', rkey: '3kclaim' }} form={null} /></Story>
