import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { imageSize } from 'image-size';
import sharp from 'sharp';
import { beforeAll, describe, expect, it } from 'vitest';
import { listed, performer, rightToLeftName, scripts } from '#lib/og/cards/fixtures.ts';
import PressKitCard from '#lib/og/cards/PressKitCard.svelte';
import SiteCard from '#lib/og/cards/SiteCard.svelte';
import { isDrawable } from '#lib/og/drawable.ts';
import { CARD, SERVED } from '#lib/og/style.ts';
import { silentLogger } from '../logger';
import { PHOTO_TYPES } from '../images';
import { cardImage } from './cards';
import { drawGallery, GALLERY, type GalleryCard, type Kind } from './gallery';
import { drawCard, layoutCard, MAX_CARD_BYTES, renderCard } from './render';

/**
 * A photo as a camera takes one: a wash of color with grain, which a PNG can't squeeze the way it does the stories'
 * flat pictures. sharp's noise is random, so this card is held to the limits here but left out of the gallery CI
 * compares by bytes.
 */
const camera = async () => {
	const grain = await sharp({
		create: {
			width: 1600,
			height: 1000,
			channels: 3,
			background: '#6a5040',
			noise: { type: 'gaussian', mean: 0, sigma: 24 }
		}
	})
		.jpeg({ quality: 90 })
		.toBuffer();

	return cardImage(grain, { ...CARD, accept: PHOTO_TYPES }, silentLogger);
};

/** The camera photo as a card's data URL, made once before the cards are drawn. */
let cameraPhoto: string | null;

/**
 * The first card drawn in a process reads the fonts and sets up resvg's and Satori's wasm, and sharp's first picture is
 * slower too: about 1 s more in all under coverage. The cards run in a new order each time, and the press kit over the
 * camera photo, the heaviest at 0.76 s warm, went past 5 s in CI's coverage run when it came first (LOC-1626). So that
 * setup happens here, under the hook's own timeout, along with the camera photo.
 */
beforeAll(async () => {
	await renderCard(SiteCard, { listed });
	cameraPhoto = await camera();
});

/** The gallery's cards and one over a camera photo. */
const CARDS: GalleryCard[] = [
	...GALLERY,
	[
		'a press kit over a camera photo',
		'pressKit',
		() => layoutCard(PressKitCard, { performer, headline: 'Rolling techno', photo: cameraPhoto })
	]
];

/**
 * How much each kind of card may draw, in bytes: the SVG Satori lays it out as (its text as paths, its pictures inline),
 * which is resvg's work, and the PNG resvg makes of it. Time on a shared machine moves from run to run, so it isn't
 * held to anything here (benchmarks/README.md); these move only when a card does, and the queue that draws cards is
 * sized on how long the slowest took (serve.ts). Each is what its kind's largest fixture measured when it was set, and
 * a tenth more for the camera photo's random grain. A card that grows past one raises it here, saying why. The
 * performer, mix, artist and site PNGs grew with their generated backdrops (LOC-1616), and the press kit's with the
 * halftone screen over its photo, which a camera photo's grain breaks up into many more colors.
 */
const BUDGETS: Record<Kind, { svg: number; png: number }> = {
	performer: { svg: 110_000, png: 135_000 },
	mix: { svg: 80_000, png: 115_000 },
	pressKit: { svg: 975_000, png: 560_000 },
	artist: { svg: 55_000, png: 85_000 },
	set: { svg: 195_000, png: 185_000 },
	space: { svg: 125_000, png: 145_000 },
	event: { svg: 200_000, png: 165_000 },
	site: { svg: 85_000, png: 115_000 },
	list: { svg: 175_000, png: 170_000 }
};

describe('every card', () => {
	it.each(CARDS)(
		'%s is served at full size, or half that when too heavy, within every app limit and its budget',
		async (_name, kind, layout) => {
			const svg = await layout();
			const png = await drawCard(svg);
			const { type, width, height } = imageSize(png);

			expect(type).toBe('png');
			expect([SERVED, CARD]).toContainEqual({ width, height });
			expect(png.byteLength).toBeLessThanOrEqual(MAX_CARD_BYTES);
			expect(Buffer.byteLength(svg), `${kind} SVG bytes`).toBeLessThanOrEqual(BUDGETS[kind].svg);
			expect(png.byteLength, `${kind} PNG bytes`).toBeLessThanOrEqual(BUDGETS[kind].png);
		}
	);
});

it('draws the gallery to one PNG a card, the same bytes on every draw, so CI can compare a head with its base', async () => {
	const site = GALLERY.filter(([name]) => name === 'the site');
	const out = mkdtempSync(join(tmpdir(), 'og-gallery-'));

	try {
		expect(await drawGallery(out, site)).toEqual(['the site.png']);
		expect(readdirSync(out)).toEqual(['the site.png']);
		expect(readFileSync(join(out, 'the site.png'))).toEqual(Buffer.from(await drawCard(await site[0][2]())));
	} finally {
		rmSync(out, { recursive: true, force: true });
	}
});

it("gives a name only in a right-to-left script the site's card, and draws the others", () => {
	expect(isDrawable(rightToLeftName)).toBe(false);
	expect(Object.values(scripts).filter(isDrawable)).toEqual(Object.values(scripts));
});
