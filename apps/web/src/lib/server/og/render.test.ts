import { imageSize } from 'image-size';
import sharp from 'sharp';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ArtistCard from '#lib/og/cards/ArtistCard.svelte';
import { fitPng, MAX_CARD_BYTES, renderCard } from './render';

/** A PNG of random pixels, which no palette shrinks much: the worst a photo behind a card could be. */
const noise = async (width: number, height: number) =>
	new Uint8Array(
		await sharp({
			create: {
				width,
				height,
				channels: 3,
				background: '#808080',
				noise: { type: 'gaussian', mean: 128, sigma: 90 }
			}
		})
			.png()
			.toBuffer()
	);

describe('drawing a card', () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('asks nothing of the network, leaving out characters its fonts lack', async () => {
		vi.stubGlobal('fetch', async (url: string) => {
			throw new Error(`a card fetched ${url}`);
		});

		const artist = { name: 'Ferrule', djCount: 2, tracks: [] };
		const png = await renderCard(ArtistCard, { ...artist, name: 'Ferrule 🌊 夜 ❤️' });

		expect(imageSize(png)).toMatchObject({ type: 'png', width: 1200, height: 630 });
		// Drawn as if the emoji and the 夜 weren't there, rather than as empty boxes.
		expect(png).toEqual(await renderCard(ArtistCard, artist));
	});

	it("draws a card's text, which reaches resvg as paths since resvg here has no fonts of its own", async () => {
		const artist = { djCount: 2, tracks: [] };

		expect(await renderCard(ArtistCard, { ...artist, name: 'Ferrule' })).not.toEqual(
			await renderCard(ArtistCard, { ...artist, name: 'Mira' })
		);
	});

	it('draws again after the dev server loads this module anew, which sets up resvg only once a process', async () => {
		const artist = { name: 'Ferrule', djCount: 2, tracks: [] };
		const first = await renderCard(ArtistCard, artist);
		vi.resetModules();
		const [again, card] = await Promise.all([import('./render'), import('#lib/og/cards/ArtistCard.svelte')]);

		expect(await again.renderCard(card.default, artist)).toEqual(first);
	});

	it('re-encodes a card over the limit with fewer colours until it fits', async () => {
		// A hundredth of a card's pixels against a hundredth of the limit: a palette's bytes go with the pixel count, so
		// 256 colors still don't fit and 16 do. At full size the 256-color encode alone took 0.7 s, and over 5 s under load.
		const max = MAX_CARD_BYTES / 100;
		const png = await noise(120, 63);

		expect(png.byteLength).toBeGreaterThan(max);
		const fitted = await fitPng(png, max);

		expect(fitted.byteLength).toBeLessThanOrEqual(max);
		expect(imageSize(fitted)).toMatchObject({ type: 'png', width: 120, height: 63 });
	});

	it('fails rather than send a card no palette brings under the limit', async () => {
		await expect(fitPng(await noise(64, 34), 100)).rejects.toThrow('over 100 bytes');
	});
});
