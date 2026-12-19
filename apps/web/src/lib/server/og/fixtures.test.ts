import { imageSize } from 'image-size';
import sharp from 'sharp';
import { beforeAll, describe, expect, it } from 'vitest';
import { defaultCover, groundOf } from '#lib/cover/render.ts';
import ArtistCard from '#lib/og/cards/ArtistCard.svelte';
import EventCard from '#lib/og/cards/EventCard.svelte';
import {
	avatar,
	event,
	longName,
	nextGig,
	party,
	performer,
	photo,
	rightToLeftName,
	scripts,
	set,
	venue,
	waveform
} from '#lib/og/cards/fixtures.ts';
import MixCard from '#lib/og/cards/MixCard.svelte';
import PerformerCard from '#lib/og/cards/PerformerCard.svelte';
import PressKitCard from '#lib/og/cards/PressKitCard.svelte';
import SetCard from '#lib/og/cards/SetCard.svelte';
import SiteCard from '#lib/og/cards/SiteCard.svelte';
import SpaceCard from '#lib/og/cards/SpaceCard.svelte';
import { isDrawable } from '#lib/og/drawable.ts';
import { CARD, SERVED } from '#lib/og/style.ts';
import { silentLogger } from '../logger';
import { PHOTO_TYPES } from '../images';
import { cardImage, coverImage, unclaimedDjCard } from './cards';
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

/** The camera photo as a card's data URL, made once before the cards are drawn. */
let cameraPhoto: string | null;

/**
 * The first card drawn in a process reads the fonts and sets up resvg's and Satori's wasm, and sharp's first picture is
 * slower too: about 1 s more in all under coverage. The cards run in a new order each time, and the press kit over the
 * camera photo, the heaviest at 0.76 s warm, went past 5 s in CI's coverage run when it came first (LOC-1626). So that
 * setup happens here, under the hook's own timeout, along with the camera photo.
 */
beforeAll(async () => {
	await renderCard(SiteCard, {});
	cameraPhoto = await camera();
});

/**
 * Every card the stories show, drawn with the props they're shown with, one over a camera photo, and a performer's and a
 * set's with a name in each script the cards draw.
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
		() => renderCard(PressKitCard, { performer, headline: 'Rolling techno', photo: cameraPhoto })
	],
	[
		'an artist',
		() => renderCard(ArtistCard, { name: 'Ferrule', djCount: 4, tracks: [{ title: 'Night Bus', supports: 3 }] })
	],
	['a DJ with their next gig and latest mix', () => renderCard(PerformerCard, { ...performer, nextGig, waveform })],
	['an unclaimed DJ', () => renderCard(PerformerCard, unclaimedDjCard({ name: 'Mira Okonkwo', links: [] }))],
	['a set', () => renderCard(SetCard, set)],
	['a set with a long title', () => renderCard(SetCard, { ...set, title: longName, dj: longName })],
	[
		'a venue over its generated cover',
		async () => renderCard(SpaceCard, { ...venue, picture: await coverImage('3lfvenue', 216, 216) })
	],
	[
		'a party with nothing coming up and no picture',
		() => renderCard(SpaceCard, { ...party, picture: null, nights: [] })
	],
	[
		'an event over its generated cover',
		async () =>
			renderCard(EventCard, {
				...event,
				cover: {
					src: await coverImage('3lfevent', CARD.width, CARD.height),
					ground: groundOf(defaultCover('3lfevent'))
				}
			})
	],
	['a cancelled event with a long name', () => renderCard(EventCard, { ...event, name: longName, cancelled: true })],
	['the site', () => renderCard(SiteCard, {})],
	...Object.entries(scripts).map(([script, name]): [string, () => Promise<Png>] => [
		`a performer named in ${script}`,
		() => renderCard(PerformerCard, { ...performer, name })
	]),
	...Object.entries(scripts).map(([script, title]): [string, () => Promise<Png>] => [
		`a set named in ${script}`,
		() => renderCard(SetCard, { ...set, title })
	]),
	...Object.entries(scripts).map(([script, name]): [string, () => Promise<Png>] => [
		`a venue named in ${script}`,
		() => renderCard(SpaceCard, { ...venue, name })
	]),
	...Object.entries(scripts).map(([script, name]): [string, () => Promise<Png>] => [
		`an event named in ${script}`,
		() => renderCard(EventCard, { ...event, name })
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
