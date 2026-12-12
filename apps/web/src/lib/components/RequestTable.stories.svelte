<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import { phone } from '#lib/testing/viewports.ts';
	import type { RequestView } from '#lib/types.ts';
	import RequestTable from './RequestTable.svelte';

	const { Story } = defineMeta({ title: 'Staff/Review requests', component: RequestTable, tags: ['autodocs'] });

	const request = (rkey: string, kind: RequestView['kind'], status: RequestView['status'], name: string, onBehalfOf?: string): RequestView => ({
		uri: `at://did:plc:pat/computer.localnetwork.moderation.request/${rkey}`,
		cid: 'c',
		rkey,
		kind,
		status,
		requester: { did: 'did:plc:pat', handle: 'pat.test' },
		repoDid: 'did:plc:pat',
		projectUri: null,
		project: { slug: rkey, name },
		venue: null,
		performer: null,
		record: { kind, onBehalfOf, createdAt: '2026-10-01T00:00:00Z' },
		createdAt: '2026-10-01T00:00:00Z',
		updatedAt: '2026-10-01T00:00:00Z',
		decision: null,
		resultProjectSlug: null,
		deletedAt: null
	});

	const requests = [
		request('3m2k7xj4a2c2a', 'claim', 'pending', 'Neon Tide'),
		request('3m2k7xj4a2c2b', 'create', 'changes_requested', 'Pirate Signal Sound System', 'did:plc:pat'),
		request('3m2k7xj4a2c2c', 'update', 'approved', 'Harbour Lights'),
		// A DJ asking to be listed in Find DJs names no project, so it reads as the DJ.
		{ ...request('3m2k7xj4a2c2d', 'list', 'pending', ''), project: null }
	];
</script>

<Story name="Review requests" args={{ requests }} />

<Story name="Review requests on a phone" args={{ requests }} globals={phone} />

<Story name="Nothing here" args={{ requests: [] }} />
