<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import { expect, within } from 'storybook/test';
	import { epkFormDefaults } from '#lib/epk.ts';
	import type { ProjectView, Viewer } from '#lib/types.ts';
	import { phone } from '#lib/testing/viewports.ts';
	import Page from './+page.svelte';

	/** A new press kit for one of the viewer's projects, before anything's typed. */
	const { Story } = defineMeta({
		title: 'Patterns/New press kit',
		parameters: { sveltekit_experimental: { state: { page: { url: new URL('https://localnetwork.computer/dashboard/projects/neon-tide/press-kits/new') } } } }
	});

	const viewer: Viewer = { did: 'did:plc:neon', handle: 'neon.test', roles: [], isAdmin: false, isStaff: false, spacesCapable: true };

	const project: ProjectView = {
		uri: 'at://did:plc:root/computer.localnetwork.project/2',
		rkey: '2',
		cid: 'c',
		slug: 'neon-tide',
		profile: { name: 'Neon Tide', kind: 'solo', genres: ['techno'], location: { city: 'Berlin', country: 'DE' } },
		managers: ['did:plc:neon'],
		status: 'active',
		revision: 1,
		createdBy: 'did:plc:neon',
		createdAt: '2026-01-01T00:00:00Z',
		updatedAt: '2026-01-01T00:00:00Z',
		avatarUrl: null
	};

	const data = {
		viewer,
		pendingRequests: 0,
		unread: 0,
		waiting: 0,
		needs: [],
		access: Promise.resolve([]),
		projects: Promise.resolve([project]),
		sections: Promise.resolve(null),
		project,
		values: epkFormDefaults
	};
</script>

<Story
	name="Starting one"
	asChild
	play={async ({ canvasElement }) => {
		await expect(within(canvasElement).getByRole('heading', { level: 1, name: 'New press kit' })).toHaveClass('title-cursor');
	}}
>
	<Page {data} params={{ slug: 'neon-tide' }} form={null} />
</Story>

<Story name="Starting one on a phone" asChild globals={phone}><Page {data} params={{ slug: 'neon-tide' }} form={null} /></Story>
