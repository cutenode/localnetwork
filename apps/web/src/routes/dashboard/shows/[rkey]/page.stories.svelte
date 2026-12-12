<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import { expect, within } from 'storybook/test';
	import { showFormDefaults } from '#lib/shows.ts';
	import type { PerformerLink, Viewer } from '#lib/types.ts';
	import { phone } from '#lib/testing/viewports.ts';
	import Page from './+page.svelte';

	/** A performer's show form: announcing a new show, or editing one already up. */
	const { Story } = defineMeta({ title: 'Patterns/Show editor' });

	const viewer: Viewer = { did: 'did:plc:neon', handle: 'neon.test', roles: [], isAdmin: false, isStaff: false, spacesCapable: true };

	const performer: PerformerLink = { uri: 'at://did:plc:root/computer.localnetwork.performer/neon', kind: 'dj', name: 'Neon Tide', href: '/@neon.test', avatarUrl: null };

	const announcing = {
		viewer,
		pendingRequests: 0,
		unread: 0,
		waiting: 0,
		needs: [],
		access: Promise.resolve([]),
		projects: Promise.resolve([]),
		sections: Promise.resolve(null),
		performer,
		isNew: true,
		values: showFormDefaults,
		geocoder: false,
		booking: null,
		saved: null
	};

	/** Tidal Hours, already up on Neon Tide's page. */
	const editing = { ...announcing, isNew: false, values: { ...showFormDefaults, name: 'Tidal Hours', city: 'Berlin', country: 'DE' } };
</script>

<Story
	name="Announcing a show"
	asChild
	play={async ({ canvasElement }) => {
		await expect(within(canvasElement).getByRole('heading', { level: 1, name: 'Announce a show' })).toHaveClass('title-cursor');
	}}
>
	<Page data={announcing} params={{ rkey: 'new' }} form={null} />
</Story>

<Story name="Announcing a show on a phone" asChild globals={phone}><Page data={announcing} params={{ rkey: 'new' }} form={null} /></Story>

<Story
	name="Editing a show"
	asChild
	play={async ({ canvasElement }) => {
		await expect(within(canvasElement).getByRole('heading', { level: 1, name: 'Tidal Hours' })).not.toHaveClass('title-cursor');
	}}
>
	<Page data={editing} params={{ rkey: 'abc' }} form={null} />
</Story>
