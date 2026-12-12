<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import type { RequestView, Viewer } from '#lib/types.ts';
	import ManageLink from './ManageLink.svelte';
	import PreviewBanner from './PreviewBanner.svelte';
	import RequestList from './RequestList.svelte';

	const { Story } = defineMeta({ title: 'Dashboard/Manage link', component: ManageLink, tags: ['autodocs'] });

	const viewer = (did: string, isStaff = false): Viewer => ({ did, handle: null, roles: isStaff ? ['moderator'] : [], isAdmin: false, isStaff, spacesCapable: true });

	const request = (rkey: string, status: RequestView['status'], name: string): RequestView => ({
		uri: `at://did:plc:pat/computer.localnetwork.moderation.request/${rkey}`,
		cid: 'c',
		rkey,
		kind: 'claim',
		status,
		requester: { did: 'did:plc:pat', handle: 'pat.test' },
		repoDid: 'did:plc:pat',
		venue: { key: rkey, name },
		performer: null,
		record: { kind: 'claim', createdAt: '2026-10-01T00:00:00Z' },
		createdAt: '2026-10-01T00:00:00Z',
		updatedAt: '2026-10-01T00:00:00Z',
		decision: null,
		deletedAt: null
	});
</script>

<Story name="Owner" args={{ viewer: viewer('did:plc:neon'), profile: { did: 'did:plc:neon' } }} />

<Story name="Owner, small" args={{ viewer: viewer('did:plc:neon'), profile: { did: 'did:plc:neon' }, size: 'sm' }} />

<Story name="Staff" args={{ viewer: viewer('did:plc:mod', true), profile: { did: 'did:plc:neon' } }} />

<!-- A visitor gets no link at all, so a frame shows that empty result and gives its screenshot something to hold. -->
<Story name="Visitor (nothing)" args={{ viewer: null, profile: { did: 'did:plc:neon' } }}>
	{#snippet template(args)}<div class="min-h-16 border border-dashed border-line"><ManageLink {...args} /></div>{/snippet}
</Story>

<Story name="Not public yet" asChild>
	<PreviewBanner status="hidden" />
</Story>

<Story name="Archived" asChild>
	<PreviewBanner status="archived" />
</Story>

<Story name="Review requests" asChild>
	<div class="max-w-xl">
		<RequestList requests={[request('halflight', 'pending', 'Halflight'), request('saffron', 'approved', 'Saffron Social'), request('neon', 'rejected', 'Neon Tide')]} />
	</div>
</Story>

<Story name="Review requests, none" asChild>
	<div class="max-w-xl"><RequestList requests={[]} /></div>
</Story>
