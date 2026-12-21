import { imageSize } from 'image-size';
import sharp from 'sharp';
import { beforeAll, describe, expect, it } from 'vitest';
import { defaultCover, groundOf } from '#lib/cover/render.ts';
import ArtistCard from '#lib/og/cards/ArtistCard.svelte';
import ArtistsCard from '#lib/og/cards/ArtistsCard.svelte';
import ChartsCard from '#lib/og/cards/ChartsCard.svelte';
import DjsCard from '#lib/og/cards/DjsCard.svelte';
import EventCard from '#lib/og/cards/EventCard.svelte';
import {
	artists,
	avatar,
	charts,
	djs,
	event,
	listed,
	longName,
	nextGig,
	party,
	performer,
	photo,
	rightToLeftName,
	rowsInScripts,
	scripts,
	set,
	shows,
	venue,
	waveform
} from '#lib/og/cards/fixtures.ts';
import MixCard, { mixLine } from '#lib/og/cards/MixCard.svelte';
import PerformerCard from '#lib/og/cards/PerformerCard.svelte';
import PressKitCard from '#lib/og/cards/PressKitCard.svelte';
import SetCard from '#lib/og/cards/SetCard.svelte';
import ShowsCard from '#lib/og/cards/ShowsCard.svelte';
import SiteCard from '#lib/og/cards/SiteCard.svelte';
import SpaceCard from '#lib/og/cards/SpaceCard.svelte';
import { isDrawable } from '#lib/og/drawable.ts';
import { CARD, SERVED } from '#lib/og/style.ts';
import { silentLogger } from '../logger';
import { PHOTO_TYPES } from '../images';
import { cardImage, coverImage, unclaimedDjCard } from './cards';
import { drawCard, layoutCard, MAX_CARD_BYTES, renderCard } from './render';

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
	await renderCard(SiteCard, { listed });
	cameraPhoto = await camera();
});

/**
 * How much each kind of card may draw, in bytes: the SVG Satori lays it out as (its text as paths, its pictures inline),
 * which is resvg's work, and the PNG resvg makes of it. Time on a shared machine moves from run to run, so it isn't
 * held to anything here (benchmarks/README.md); these move only when a card does, and the queue that draws cards is
 * sized on how long the slowest took (serve.ts). Each is what its kind's largest fixture measured when it was set, and
 * a tenth more for the camera photo's random grain. A card that grows past one raises it here, saying why. The
 * performer, mix, artist and site PNGs grew with their generated backdrops (LOC-1616), and the press kit's with the
 * halftone screen over its photo, which a camera photo's grain breaks up into many more colors.
 */
const BUDGETS = {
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

/** A card fixture: what it is, its kind's budget (BUDGETS), and its layout. */
type Fixture = [name: string, kind: keyof typeof BUDGETS, layout: () => Promise<string>];

/**
 * Every card the stories show, laid out with the props they're shown with, one over a camera photo, and a performer's
 * and a set's with a name in each script the cards draw.
 */
const CARDS: Fixture[] = [
	['a performer with a picture', 'performer', () => layoutCard(PerformerCard, performer)],
	[
		'a performer with a long name and no picture',
		'performer',
		() => layoutCard(PerformerCard, { ...performer, name: longName, avatar: null })
	],
	[
		'a mix with a cover',
		'mix',
		() =>
			layoutCard(MixCard, {
				title: 'Late Room',
				performer: 'Neon Tide',
				line: mixLine(3720, 18),
				cover: avatar,
				tracks: 18,
				waveform
			})
	],
	[
		'a press kit over its photo',
		'pressKit',
		() => layoutCard(PressKitCard, { performer, headline: 'Rolling techno', photo })
	],
	[
		'a press kit over a camera photo',
		'pressKit',
		() => layoutCard(PressKitCard, { performer, headline: 'Rolling techno', photo: cameraPhoto })
	],
	[
		'an artist',
		'artist',
		() => layoutCard(ArtistCard, { name: 'Ferrule', djCount: 4, tracks: [{ title: 'Night Bus', supports: 3 }] })
	],
	[
		'a DJ with their next gig and latest mix',
		'performer',
		() => layoutCard(PerformerCard, { ...performer, nextGig, waveform })
	],
	[
		'an unclaimed DJ',
		'performer',
		() => layoutCard(PerformerCard, unclaimedDjCard({ name: 'Mira Okonkwo', links: [] }))
	],
	['a set', 'set', () => layoutCard(SetCard, set)],
	['a set with a long title', 'set', () => layoutCard(SetCard, { ...set, title: longName, dj: longName })],
	[
		'a venue over its generated cover',
		'space',
		async () => layoutCard(SpaceCard, { ...venue, picture: await coverImage('3lfvenue', 216, 216) })
	],
	[
		'a party with nothing coming up and no picture',
		'space',
		() => layoutCard(SpaceCard, { ...party, picture: null, nights: [] })
	],
	[
		'an event over its generated cover',
		'event',
		async () =>
			layoutCard(EventCard, {
				...event,
				cover: {
					src: await coverImage('3lfevent', CARD.width, CARD.height),
					ground: groundOf(defaultCover('3lfevent'))
				}
			})
	],
	[
		'a cancelled event with a long name',
		'event',
		() => layoutCard(EventCard, { ...event, name: longName, cancelled: true })
	],
	['the site', 'site', () => layoutCard(SiteCard, { listed })],
	['the charts on their podium', 'list', () => layoutCard(ChartsCard, charts)],
	['the charts with a name in each script', 'list', () => layoutCard(ChartsCard, { ...charts, rows: rowsInScripts })],
	['the next shows on their bill', 'list', () => layoutCard(ShowsCard, shows)],
	[
		'shows with long names and places',
		'list',
		() =>
			layoutCard(ShowsCard, { ...shows, rows: shows.rows.map((row) => ({ ...row, name: longName, note: longName })) })
	],
	['the cities with the most DJs on a radar', 'list', () => layoutCard(DjsCard, djs)],
	['the artists as a mix', 'list', () => layoutCard(ArtistsCard, artists)],
	[
		'the artists with a name in each script',
		'list',
		() => layoutCard(ArtistsCard, { ...artists, rows: rowsInScripts })
	],
	['nothing listed yet', 'list', () => layoutCard(DjsCard, { ...djs, rows: [] })],
	...Object.entries(scripts).map(([script, name]): Fixture => [
		`a performer named in ${script}`,
		'performer',
		() => layoutCard(PerformerCard, { ...performer, name })
	]),
	...Object.entries(scripts).map(([script, title]): Fixture => [
		`a set named in ${script}`,
		'set',
		() => layoutCard(SetCard, { ...set, title })
	]),
	...Object.entries(scripts).map(([script, name]): Fixture => [
		`a venue named in ${script}`,
		'space',
		() => layoutCard(SpaceCard, { ...venue, name })
	]),
	...Object.entries(scripts).map(([script, name]): Fixture => [
		`an event named in ${script}`,
		'event',
		() => layoutCard(EventCard, { ...event, name })
	])
];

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

it("gives a name only in a right-to-left script the site's card, and draws the others", () => {
	expect(isDrawable(rightToLeftName)).toBe(false);
	expect(Object.values(scripts).filter(isDrawable)).toEqual(Object.values(scripts));
});
