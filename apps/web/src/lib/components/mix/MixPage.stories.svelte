<script module lang="ts">
	import { defineMeta } from '@storybook/sveltekit';
	import { expect, within } from 'storybook/test';
	import { sampleReport } from '#lib/mix/sample.ts';
	import { light } from '#lib/testing/light.ts';
	import { desktop, phone } from '#lib/testing/viewports.ts';
	import MixPage from './MixPage.svelte';

	/**
	 * A mix's page with its tracklist, under its performer: a DJ's (`/@<handle>/mixes/<n>`), linking the set it was
	 * recorded at. Each at 1280px and 390px, in both palettes.
	 */
	const { Story } = defineMeta({ title: 'Pages/Mix', component: MixPage, parameters: { layout: 'fullscreen' } });

	const set = { uri: 'at://did:plc:neon/computer.localnetwork.dj.set/3kset', cid: 'bafylinked' };

	const dj = {
		by: { name: 'Neon Tide', href: '/@neon.test', avatarUrl: null },
		mix: { title: 'Tidal Hours 004', url: 'https://soundcloud.com/example-neon-tide/tidal-hours-004', set },
		report: sampleReport,
		sets: Promise.resolve(new Map([[set.uri, { ...set, title: 'Closing', date: '2026-09-01', venue: 'Halle Nord', trackCount: 24 }]])),
		source: Promise.resolve(null)
	};

	const shows = (text: string) => async ({ canvasElement }: { canvasElement: HTMLElement }) => {
		await expect(await within(canvasElement).findByText(text)).toBeInTheDocument();
	};
</script>

<Story name="A DJ's" args={dj} globals={desktop} tags={['desktop-only']} play={shows('Closing')} />

<Story name="A DJ's, light" args={dj} globals={desktop} tags={['desktop-only']} beforeEach={light} play={shows('Closing')} />

<Story name="A DJ's, phone" args={dj} globals={phone} play={shows('Neon Tide')} />

<Story name="A DJ's, phone, light" args={dj} globals={phone} beforeEach={light} play={shows('Neon Tide')} />
