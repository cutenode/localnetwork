<script module lang="ts">
	import { defineMeta } from '@storybook/sveltekit';
	import { expect, within } from 'storybook/test';
	import { light } from '#lib/testing/light.ts';
	import { PAGE_META } from '#lib/testing/page-meta.ts';
	import { desktop, phone } from '#lib/testing/viewports.ts';
	import UnclaimedDjPage from './+page.svelte';
	import type { PageData } from './$types';

	/**
	 * The page of a DJ a lineup names before they have a profile: their links, that they can't be booked yet, and the way
	 * to claim it. With links and with none, at 1280px and 390px, in the dark palette and the light one.
	 */
	const { Story } = defineMeta({
		title: 'Pages/Unclaimed DJ',
		parameters: { layout: 'fullscreen' }
	});

	const dj: PageData['dj'] = {
		name: 'DJ Ada Lovelace and the Difference Engine',
		links: [
			{ kind: 'soundcloud', url: 'https://soundcloud.com/ada-lovelace-difference-engine-sound-system' },
			{ kind: 'instagram', url: 'https://instagram.com/ada.wav' },
			{ kind: 'website', url: 'https://ada.example/' }
		]
	};

	const base = { viewer: null, pendingRequests: 0, meta: PAGE_META, dj, claimHref: '/login?next=%2Fdashboard%2Fclaim%2Fdj%2F3kada22222222' };

	const params = { rkey: '3kada22222222', name: 'dj-ada' };

	/** No booking, and the claim through sign-in. */
	const cantBook = async ({ canvasElement }: { canvasElement: HTMLElement }) => {
		const canvas = within(canvasElement);

		await expect(canvas.getByRole('heading', { name: "Can't book yet" })).toBeInTheDocument();
		await expect(canvas.getByRole('link', { name: 'Claim it' })).toHaveAttribute('href', base.claimHref);
		await expect(canvas.queryByRole('link', { name: /book/i })).toBeNull();
	};

	const noLinks = async ({ canvasElement }: { canvasElement: HTMLElement }) => {
		await expect(within(canvasElement).getByText('No links yet.')).toBeInTheDocument();
	};
</script>

<Story name="With links" asChild globals={desktop} tags={['desktop-only']} play={cantBook}><UnclaimedDjPage data={base} {params} form={null} /></Story>

<Story name="With links, light" asChild globals={desktop} tags={['desktop-only']} beforeEach={light} play={cantBook}><UnclaimedDjPage data={base} {params} form={null} /></Story>

<Story name="With links, phone" asChild globals={phone} play={cantBook}><UnclaimedDjPage data={base} {params} form={null} /></Story>

<Story name="With links, phone, light" asChild globals={phone} beforeEach={light} play={cantBook}><UnclaimedDjPage data={base} {params} form={null} /></Story>

<Story name="No links" asChild globals={desktop} tags={['desktop-only']} play={noLinks}><UnclaimedDjPage data={{ ...base, dj: { ...dj, name: 'Bo', links: [] } }} {params} form={null} /></Story>

<Story name="No links, phone, light" asChild globals={phone} beforeEach={light} play={noLinks}><UnclaimedDjPage data={{ ...base, dj: { ...dj, name: 'Bo', links: [] } }} {params} form={null} /></Story>
