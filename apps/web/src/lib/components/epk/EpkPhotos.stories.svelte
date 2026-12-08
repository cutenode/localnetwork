<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import { within } from 'storybook/test';
	import { phone } from '#lib/testing/viewports.ts';
	import EpkPhotos from './EpkPhotos.svelte';

	const image = (cid: string) => ({ $type: 'blob' as const, ref: { $link: cid }, mimeType: 'image/png', size: 1 });

	// Each "blob" is a file in .storybook/static/photos, landscape, portrait and square, so the grid shows how each crops.
	const photos = [
		{ image: image('halle-nord.png'), alt: 'Neon Tide at Halle Nord', credit: 'Mara Okafor' },
		{ image: image('behind-the-decks.png'), alt: 'Neon Tide behind the decks', aspectRatio: { width: 1600, height: 2000 }, onRequest: true },
		{ image: image('outside.png'), alt: 'Neon Tide outside the club' }
	];

	/** A press kit's photos, with a credit, a size, or neither under each. */
	const { Story } = defineMeta({
		title: 'Press kits/Photos',
		component: EpkPhotos,
		tags: ['autodocs'],
		args: { photos, base: '/photos' },
		// Waits for each photo to load and decode, so a missing one fails the story.
		play: async ({ canvasElement }) => {
			for (const { alt } of photos) await within(canvasElement).getByRole<HTMLImageElement>('img', { name: alt }).decode();
		}
	});
</script>

<Story name="Photos" />

<Story name="Phone" globals={phone} />
