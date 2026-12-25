<script module lang="ts">
	import { defineMeta } from '@storybook/sveltekit';
	import { expect, userEvent, within } from 'storybook/test';
	import { neonPlaying } from '#lib/testing/profiles.ts';
	import { desktop, phone } from '#lib/testing/viewports.ts';
	import DjTrackLists from './DjTrackLists.svelte';

	const [{ picks, playlists }] = neonPlaying({ lists: true });

	/** Neon's Picks and shared playlists from the seed data, as locallibrary publishes them. */
	const { Story } = defineMeta({ title: 'Patterns/DJ track lists', component: DjTrackLists, tags: ['autodocs'], args: { picks, playlists } });
</script>

<!-- A playlist's tracks open under it, a hidden one as Unreleased with nothing else of it. -->
<Story
	name="Every list"
	globals={desktop}
	tags={['desktop-only']}
	play={async ({ canvasElement }) => {
		const canvas = within(canvasElement);

		await userEvent.click(canvas.getAllByText('Tracklist')[0]);
		await expect(canvas.getAllByText('Unreleased')).toHaveLength(2);
	}}
/>

<Story name="Only Picks" args={{ playlists: [] }} globals={desktop} tags={['desktop-only']} />

<Story name="Only playlists" args={{ picks: null }} globals={desktop} tags={['desktop-only']} />

<Story name="Phone" globals={phone} />
