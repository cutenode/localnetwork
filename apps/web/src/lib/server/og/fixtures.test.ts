import { imageSize } from 'image-size';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import ArtistCard from '#lib/og/cards/ArtistCard.svelte';
import { avatar, longName, performer, photo, rightToLeftName, scripts, waveform } from '#lib/og/cards/fixtures.ts';
import MixCard from '#lib/og/cards/MixCard.svelte';
import PerformerCard from '#lib/og/cards/PerformerCard.svelte';
import PressKitCard from '#lib/og/cards/PressKitCard.svelte';
import SiteCard from '#lib/og/cards/SiteCard.svelte';
import { isDrawable } from '#lib/og/drawable.ts';
import { CARD, SERVED } from '#lib/og/style.ts';
import { silentLogger } from '../logger';
import { PHOTO_TYPES } from '../images';
import { cardImage } from './cards';
import { MAX_CARD_BYTES, type Png, renderCard } from './render';

/**
 * A photo as a camera takes one: a wash of color with grain, which a PNG can't squeeze the way it does the stories'
 * flat pictures. Seeded noise isn't offered by sharp, so the grain is the same on every run only because the input is.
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

/**
 * Every card the stories show, drawn with the props they're shown with, one over a camera photo, and a performer's with a
 * name in each script the cards draw.
 */
const CARDS: [name: string, draw: () => Promise<Png>][] = [
	['a performer with a picture', () => renderCard(PerformerCard, performer)],
	[
		'a performer with a long name and no picture',
		() => renderCard(PerformerCard, { ...performer, name: longName, avatar: null })
	],
	[
		'a mix with a cover',
		() =>
			renderCard(MixCard, {
				title: 'Late Room',
				performer: 'Neon Tide',
				durationSecs: 3720,
				tracks: 18,
				cover: avatar,
				waveform
			})
	],
	['a press kit over its photo', () => renderCard(PressKitCard, { performer, headline: 'Rolling techno', photo })],
	[
		'a press kit over a camera photo',
		async () => renderCard(PressKitCard, { performer, headline: 'Rolling techno', photo: await camera() })
	],
	[
		'an artist',
		() => renderCard(ArtistCard, { name: 'Ferrule', djCount: 4, tracks: [{ title: 'Night Bus', supports: 3 }] })
	],
	['the site', () => renderCard(SiteCard, {})],
	...Object.entries(scripts).map(([script, name]): [string, () => Promise<Png>] => [
		`a performer named in ${script}`,
		() => renderCard(PerformerCard, { ...performer, name })
	])
];

describe('every card', () => {
	it.each(CARDS)(
		'%s is served at full size, or half that when too heavy, within every app limit',
		async (_name, draw) => {
			const png = await draw();
			const { type, width, height } = imageSize(png);

			expect(type).toBe('png');
			expect([SERVED, CARD]).toContainEqual({ width, height });
			expect(png.byteLength).toBeLessThanOrEqual(MAX_CARD_BYTES);
		}
	);
});

it("gives a name only in a right-to-left script the site's card, and draws the others", () => {
	expect(isDrawable(rightToLeftName)).toBe(false);
	expect(Object.values(scripts).filter(isDrawable)).toEqual(Object.values(scripts));
});
