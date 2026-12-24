<script module lang="ts">
	import { defineMeta } from '@storybook/sveltekit';
	import { expect, userEvent, within } from 'storybook/test';
	import { dj, neon, profile, waiting } from '#lib/profile-tabs/stories/fixtures.ts';
	import { light } from '#lib/testing/light.ts';
	import { desktop, phone } from '#lib/testing/viewports.ts';
	import ProfileTabs from './ProfileTabs.svelte';

	/** A person's profile sections as tabs, with Neon from the seed data; the first two at 1280px, the rest at 390px too. */
	const { Story } = defineMeta({
		title: 'Profile tabs/All tabs',
		component: ProfileTabs,
		tags: ['autodocs'],
		args: { profile: neon, sets: undefined, dj, requested: null }
	});
</script>

<Story
	name="Every tab"
	globals={desktop}
	play={async ({ canvasElement }) => {
		const canvas = within(canvasElement);
		const tab = (name: string) => canvas.getByRole('tab', { name });

		await expect(canvas.getAllByRole('tab').map((link) => link.textContent)).toEqual(['About', 'Mixes', 'Sets', 'Playlists', 'How they play']);
		await expect(tab('About')).toHaveAttribute('aria-selected', 'true');
		tab('About').focus();
		await userEvent.keyboard('{ArrowRight}');
		await expect(tab('Mixes')).toHaveFocus();
		await userEvent.keyboard('{End}');
		await expect(tab('How they play')).toHaveFocus();
	}}
/>

<!-- On a phone the tabs run out to the screen's edges, past the page's gutter, so these draw inside that gutter. -->
<Story
	name="Every tab on a phone"
	globals={phone}
	asChild
	play={async ({ canvasElement }) => {
		const row = within(canvasElement).getByRole('tablist');
		// Scrolled to its end, the last tab sits clear of the row's 3rem fade. Then back, for the screenshot.
		row.scrollLeft = row.scrollWidth;
		const last = within(row).getByRole('tab', { name: 'How they play' }).getBoundingClientRect();
		await expect(row.getBoundingClientRect().right - last.right).toBeGreaterThanOrEqual(48);
		row.scrollLeft = 0;
	}}
>
	<div class="container-page"><ProfileTabs profile={neon} sets={undefined} {dj} requested={null} /></div>
</Story>

<Story
	name="Linked to Sets"
	args={{ requested: 'sets' }}
	globals={desktop}
	play={async ({ canvasElement }) => {
		await expect(within(canvasElement).getByRole('tabpanel', { name: 'Sets' })).toBeInTheDocument();
	}}
/>

<Story name="Linked to Sets, light" args={{ requested: 'sets' }} globals={desktop} beforeEach={light} />

<Story name="Linked to Sets on a phone" globals={phone} asChild>
	<div class="container-page"><ProfileTabs profile={neon} sets={undefined} {dj} requested="sets" /></div>
</Story>

<!-- One section shows under its heading, with no tabs to choose between. -->
<Story
	name="One section"
	args={{ profile: profile({}, 'Plays long techno sets in Berlin.'), dj: [] }}
	globals={phone}
	play={async ({ canvasElement }) => {
		await expect(within(canvasElement).queryByRole('tablist')).toBeNull();
	}}
/>

<!-- Sets and stats still on their way, with nothing else to show yet. -->
<Story name="Loading" args={{ profile: profile({}), dj: waiting }} globals={phone} />

<Story name="Nothing yet" args={{ profile: profile({}), dj: [] }} globals={phone} />
