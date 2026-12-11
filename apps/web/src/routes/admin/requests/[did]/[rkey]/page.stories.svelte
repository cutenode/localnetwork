<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import { ada, neon, neonTide, request } from '#lib/testing/requests.ts';
	import { light } from '#lib/testing/light.ts';
	import { desktop, phone } from '#lib/testing/viewports.ts';
	import ReviewPage from './+page.svelte';

	/**
	 * The staff review of a change request whose avatar is a type the site won't show, which approval refuses, and of a
	 * claim on an unclaimed DJ.
	 */
	const { Story } = defineMeta({ title: 'Patterns/Request review' });

	const data = {
		viewer: ada,
		pendingRequests: 1,
		request: request('update'),
		project: neonTide,
		listing: null,
		changes: [{ field: 'profile.avatar', after: 'image yuq3pkca' }],
		detailChanges: [],
		stale: false,
		managers: [neon],
		decided: null,
		history: [],
		trail: [],
		verification: null,
		avatar: { type: 'image/svg+xml', shown: false },
		tracklists: []
	};

	/** A claim on a DJ a lineup named, with the links the host gave them for staff to check. */
	const djClaim = {
		...data,
		project: null,
		managers: [],
		changes: [],
		avatar: null,
		request: request('claim', {
			projectUri: null,
			project: null,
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

<Story name="Avatar the site can't show" asChild><ReviewPage {data} params={{ did: 'did:plc:dj', rkey: '3kupdate' }} form={null} /></Story>

<Story name="Avatar the site can't show, on a phone" asChild globals={phone}><ReviewPage {data} params={{ did: 'did:plc:dj', rkey: '3kupdate' }} form={null} /></Story>

<Story name="Claim on a DJ not on Local Network" asChild globals={desktop}><ReviewPage data={djClaim} params={{ did: 'did:plc:dj', rkey: '3kclaim' }} form={null} /></Story>

<Story name="Claim on a DJ not on Local Network, light" asChild globals={desktop} beforeEach={light}><ReviewPage data={djClaim} params={{ did: 'did:plc:dj', rkey: '3kclaim' }} form={null} /></Story>

<Story name="Claim on a DJ not on Local Network, phone" asChild globals={phone}><ReviewPage data={djClaim} params={{ did: 'did:plc:dj', rkey: '3kclaim' }} form={null} /></Story>

<Story name="Claim on a DJ not on Local Network, phone, light" asChild globals={phone} beforeEach={light}><ReviewPage data={djClaim} params={{ did: 'did:plc:dj', rkey: '3kclaim' }} form={null} /></Story>
