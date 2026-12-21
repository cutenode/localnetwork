import { Resvg } from '@resvg/resvg-wasm';
import { imageSize } from 'image-size';
import sharp from 'sharp';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ArtistCard from '#lib/og/cards/ArtistCard.svelte';
import { performer } from '#lib/og/cards/fixtures.ts';
import PressKitCard from '#lib/og/cards/PressKitCard.svelte';
import { CARD } from '#lib/og/style.ts';
import { drawCard, fitPng, layoutCard, renderCard } from './render';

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

	it('asks nothing of the network, even for the emoji and the CJK it draws', async () => {
		vi.stubGlobal('fetch', async (url: string) => {
			throw new Error(`a card fetched ${url}`);
		});

		const artist = { name: 'Ferrule', djCount: 2, tracks: [] };
		const png = await renderCard(ArtistCard, { ...artist, name: 'Ferrule 🌊 夜 ❤️' });

		// Twice the size it's laid out at, for screens with two or more pixels a point.
		expect(imageSize(png)).toMatchObject({ type: 'png', width: 2400, height: 1260 });
		expect(png).not.toEqual(await renderCard(ArtistCard, artist));
	});

	// Two characters of a script drawn as empty boxes would come out the same.
	it.each([
		['Latin Extended', 'ł', 'ő'],
		['Vietnamese', 'ệ', 'ẫ'],
		['Cyrillic', 'Ж', 'Щ'],
		['Greek', 'α', 'β'],
		['kana', 'ネ', 'オ'],
		['Han', '夜', '朝'],
		['simplified Han, which Japanese lacks', '们', '这'],
		['Hangul', '네', '온'],
		['emoji', '🌊', '🔥']
	])('draws %s', async (_script, one, other) => {
		const artist = { djCount: 2, tracks: [] };

		expect(await renderCard(ArtistCard, { ...artist, name: `Ferrule ${one}` })).not.toEqual(
			await renderCard(ArtistCard, { ...artist, name: `Ferrule ${other}` })
		);
	});

	it('leaves out what it has no font or picture for, rather than drawing empty boxes', async () => {
		const artist = { djCount: 2, tracks: [] };
		const plain = await renderCard(ArtistCard, { ...artist, name: 'Ferrule' });

		// Arabic, which Satori would set left to right (LOC-1549), and a flag, which Noto's set has no picture of.
		expect(await renderCard(ArtistCard, { ...artist, name: 'Ferrule نيون' })).toEqual(plain);
		expect(await renderCard(ArtistCard, { ...artist, name: 'Ferrule 🇺🇸' })).toEqual(plain);
	});

	it("draws a card's text, which reaches resvg as paths since resvg here has no fonts of its own", async () => {
		const artist = { djCount: 2, tracks: [] };

		expect(await renderCard(ArtistCard, { ...artist, name: 'Ferrule' })).not.toEqual(
			await renderCard(ArtistCard, { ...artist, name: 'Mira' })
		);
	});

	it.each([
		{
			what: 'a backdrop',
			has: 'data-backdrop',
			layout: async () => layoutCard(ArtistCard, { name: 'Ferrule', djCount: 2, tracks: [] })
		},
		{
			what: 'a photo under a halftone',
			has: 'data:image/png',
			layout: async () =>
				layoutCard(PressKitCard, {
					performer,
					headline: 'Rolling techno, all night',
					photo: `data:image/png;base64,${(
						await sharp({ create: { width: 120, height: 63, channels: 3, background: '#5a5a70' } })
							.png()
							.toBuffer()
					).toString('base64')}`
				})
		}
	])('draws $what square for square as Satori lays it out', async ({ has, layout }) => {
		const svg = await layout();
		const asLaidOut = new Resvg(svg, { fitTo: { mode: 'width', value: CARD.width } }).render();

		expect(svg).toContain(has);
		expect(await drawCard(svg, CARD.width)).toEqual(await fitPng(new Uint8Array(asLaidOut.asPng())));
	});

	it('draws again after the dev server loads this module anew, which sets up resvg only once a process', async () => {
		const artist = { name: 'Ferrule', djCount: 2, tracks: [] };
		const first = await renderCard(ArtistCard, artist);
		vi.resetModules();
		const [again, card] = await Promise.all([import('./render'), import('#lib/og/cards/ArtistCard.svelte')]);

		expect(await again.renderCard(card.default, artist)).toEqual(first);
	});

	it('halves a card over the limit, keeping every color, before it takes any away', async () => {
		// A hundredth of a card's pixels against a hundredth of the limit: at full size the 256-color encode alone took
		// 0.7 s, and over 5 s under load.
		const png = await noise(120, 64);
		const halved = await sharp(png).resize(60).png().toBuffer();

		expect(await fitPng(png, png.byteLength)).toBe(png);
		const fitted = await fitPng(png, halved.byteLength);

		expect(imageSize(fitted)).toMatchObject({ type: 'png', width: 60, height: 32 });
		expect((await sharp(fitted).metadata()).isPalette).toBe(false);
	});

	it('takes colors away from a halved card still over the limit until it fits', async () => {
		const png = await noise(120, 64);
		const max = (await sharp(png).resize(60).png().toBuffer()).byteLength - 1;
		const fitted = await fitPng(png, max);

		expect(fitted.byteLength).toBeLessThanOrEqual(max);
		expect(imageSize(fitted)).toMatchObject({ type: 'png', width: 60, height: 32 });
		expect((await sharp(fitted).metadata()).isPalette).toBe(true);
	});

	it('fails rather than send a card no palette brings under the limit', async () => {
		await expect(fitPng(await noise(64, 34), 100)).rejects.toThrow('over 100 bytes');
	});
});
