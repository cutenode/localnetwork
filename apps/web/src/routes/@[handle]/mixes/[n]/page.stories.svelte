<script module lang="ts">
	import { defineMeta } from '@storybook/sveltekit';
	import { expect, within } from 'storybook/test';
	import { sampleReport } from '#lib/mix/sample.ts';
	import { PAGE_META } from '#lib/testing/page-meta.ts';
	import { NEON } from '#lib/testing/profiles.ts';
	import { phone } from '#lib/testing/viewports.ts';
	import type { Viewer } from '#lib/types.ts';
	import Page from './+page.svelte';
	import MixEditor from './MixEditor.svelte';
	import { page as pageState } from '$app/state';

	/** A DJ's own mix page with its edit bar, and in edit mode, where the title, link, length, year and linked set are fields. */
	const { Story } = defineMeta({
		title: 'Patterns/Mix page',
		parameters: { layout: 'fullscreen' },
		beforeEach() {
			pageState.url = new URL('https://localnetwork.computer/@neon.test/mixes/1');
		}
	});

	const owner: Viewer = { did: NEON, handle: 'neon.test', roles: [], isAdmin: false, isStaff: false, spacesCapable: true };

	const set = { uri: `at://${NEON}/computer.localnetwork.dj.set/3kset`, cid: 'bafylinked' };

	const closing = { ...set, title: 'Closing', date: '2026-09-01', venue: 'Halle Nord', trackCount: 24 };

	/** Neon's first mix's page as Neon sees it, with the editor open when `editing`. */
	const owned = (editing: boolean) => ({
		viewer: owner,
		pendingRequests: 0,
		performer: { name: 'Neon Tide', href: '/@neon.test', avatarUrl: null },
		mix: { title: 'Tidal Hours 004', url: 'https://soundcloud.com/example-neon-tide/tidal-hours-004', set },
		report: sampleReport,
		sets: Promise.resolve(new Map([[set.uri, closing]])),
		source: Promise.resolve(null),
		n: 1,
		meta: PAGE_META,
		subject: { kind: 'profile' as const, uri: `at://${NEON}/computer.localnetwork.profile/self#mix-1` },
		can: ['page.edit'] satisfies ['page.edit'],
		role: 'owner' as const,
		editing,
		version: 'bafyprofile',
		signedOut: false,
		editor: editing
			? {
					values: {
						mixTitle: 'Tidal Hours 004',
						mixUrl: 'https://soundcloud.com/example-neon-tide/tidal-hours-004',
						mixDuration: '62',
						mixYear: '2026',
						mixSet: `${set.uri} ${set.cid}`
					},
					sets: Promise.resolve([closing])
				}
			: null,
		Editor: MixEditor
	});

	const refused = {
		error: 'Another of your mixes has this link',
		values: { mixTitle: 'Tidal Hours 004', mixUrl: 'https://soundcloud.com/example-neon-tide/tidal-hours-003' },
		field: { name: 'mixUrl', row: 0 },
		reauth: false
	};

	const editingTitle = async ({ canvasElement }: { canvasElement: HTMLElement }) => {
		await expect(await within(canvasElement).findByRole('textbox', { name: 'Title' })).toHaveValue('Tidal Hours 004');
	};
</script>

<Story
	name="Your mix"
	asChild
	play={async ({ canvasElement }) => {
		await expect(await within(canvasElement).findByRole('link', { name: 'Edit' })).toBeInTheDocument();
	}}
>
	<Page data={owned(false)} params={{ handle: 'neon.test', n: '1' }} form={null} />
</Story>

<Story name="Editing your mix" asChild play={editingTitle}>
	<Page data={owned(true)} params={{ handle: 'neon.test', n: '1' }} form={null} />
</Story>

<Story name="Editing your mix on a phone" asChild globals={phone} play={editingTitle}>
	<Page data={owned(true)} params={{ handle: 'neon.test', n: '1' }} form={null} />
</Story>

<Story
	name="Your mix didn't save"
	asChild
	play={async ({ canvasElement }) => {
		await expect(await within(canvasElement).findByRole('textbox', { name: 'Link' })).toHaveAccessibleDescription(refused.error);
	}}
>
	<Page data={owned(true)} params={{ handle: 'neon.test', n: '1' }} form={refused} />
</Story>
