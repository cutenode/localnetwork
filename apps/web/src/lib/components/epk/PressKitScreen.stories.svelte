<script module lang="ts">
	import { defineMeta } from '@storybook/sveltekit';
	import { expect, within } from 'storybook/test';
	import { epkFormDefaults } from '#lib/epk.ts';
	import { light } from '#lib/testing/light.ts';
	import { NEON_KIT_PERFORMER, neonKit } from '#lib/testing/press-kits.ts';
	import { desktop, phone } from '#lib/testing/viewports.ts';
	import NewKitScreen from './NewKitScreen.svelte';
	import PressKitScreen from './PressKitScreen.svelte';
	import { page } from '$app/state';

	/**
	 * A press kit's page as its route draws it: its editor (opened with `?edit`) with a notice and someone waiting, or
	 * asking to sign in again, the press kit as published for the people who manage it, and a new press kit's editor.
	 * 1280px dark and 390px light.
	 */
	const { Story } = defineMeta({
		title: 'Press kits/Screen',
		component: PressKitScreen,
		parameters: { layout: 'fullscreen' },
		beforeEach() {
			page.params = { rkey: '3kclubs' };
			page.url = new URL('https://localnetwork.computer/@neon.test/press-kits/3kclubs?edit');
		}
	});

	const epk = neonKit('3kclubs', 'Clubs');

	const screen = { name: 'Neon Tide', href: '/@neon.test', mixesHref: '/@me?edit', viewerDid: 'did:plc:neon' };

	const editor = {
		...screen,
		view: null,
		editor: {
			epk,
			title: 'Clubs',
			draft: { status: 'current' as const, updatedAt: '2026-10-28T09:00:00Z' },
			others: [],
			values: { ...epkFormDefaults, title: 'Clubs', headline: epk.record.headline ?? '', cid: epk.cid },
			waiting: 2,
			notice: 'Draft saved. Everyone who manages these press kits can see it.'
		}
	};

	const managing = {
		...screen,
		editor: null,
		view: { epk, access: { kind: 'manager' as const }, content: null, performer: NEON_KIT_PERFORMER, dj: [], inquiryHref: null }
	};

	const fresh = { ...screen, values: epkFormDefaults };
</script>

<Story name="Editor" args={editor} globals={desktop} tags={['desktop-only']} />

<Story name="Editor, phone, light" args={editor} globals={phone} beforeEach={light} />

<Story
	name="Editor, sign in again"
	args={{ ...editor, form: { error: 'Sign in again to save press kits', reauth: true } }}
	globals={desktop}
	tags={['desktop-only']}
	play={async ({ canvasElement }) => {
		const signIn = within(canvasElement).getByRole('button', { name: 'Sign in again' }).closest('form')!;
		await expect(new FormData(signIn).get('next')).toBe('/@neon.test/press-kits/3kclubs?edit');
	}}
/>

<Story name="Published, for its team" args={managing} globals={desktop} tags={['desktop-only']} />

<Story name="New press kit, phone, light" asChild globals={phone} beforeEach={light}><NewKitScreen {...fresh} /></Story>

<Story
	name="New press kit"
	asChild
	globals={desktop}
	tags={['desktop-only']}
	play={async ({ canvasElement }) => {
		await expect(within(canvasElement).getByRole('heading', { level: 1, name: 'New press kit' })).toHaveClass('title-cursor');
	}}
>
	<NewKitScreen {...fresh} />
</Story>
