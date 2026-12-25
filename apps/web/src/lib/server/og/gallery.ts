// The cards the stories show, laid out through the server's pipeline (layoutCard, then drawCard, as every /og/ route
// draws one), with the props the stories show it with. fixtures.test.ts holds each to the app's limits, and
// scripts/og-gallery.ts draws them all for CI's link previews (.github/workflows/web-ci.yml), at a pull request's head
// and at its base, so the cards that changed show on the pull request as a link preview would show them.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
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
import { CARD } from '#lib/og/style.ts';
import { coverImage, unclaimedDjCard } from './cards';
import { drawCard, layoutCard } from './render';

/** What a card is (fixtures.test.ts's budgets are by kind). */
export type Kind = 'performer' | 'mix' | 'pressKit' | 'artist' | 'set' | 'space' | 'event' | 'site' | 'list';

/** A card: what it shows, its kind, and its layout. */
export type GalleryCard = [name: string, kind: Kind, layout: () => Promise<string>];

/**
 * The stories' cards, and a performer's, set's, venue's and event's named in each script. Each draws the same bytes every
 * time, so CI can compare a head's with its base's.
 */
export const GALLERY: GalleryCard[] = [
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
	...Object.entries(scripts).map(([script, name]): GalleryCard => [
		`a performer named in ${script}`,
		'performer',
		() => layoutCard(PerformerCard, { ...performer, name })
	]),
	...Object.entries(scripts).map(([script, title]): GalleryCard => [
		`a set named in ${script}`,
		'set',
		() => layoutCard(SetCard, { ...set, title })
	]),
	...Object.entries(scripts).map(([script, name]): GalleryCard => [
		`a venue named in ${script}`,
		'space',
		() => layoutCard(SpaceCard, { ...venue, name })
	]),
	...Object.entries(scripts).map(([script, name]): GalleryCard => [
		`an event named in ${script}`,
		'event',
		() => layoutCard(EventCard, { ...event, name })
	])
];

/** Draws each card to `<out>/<its name>.png`, one at a time as the server's queue does, and returns the files' names. */
export async function drawGallery(out: string, cards = GALLERY): Promise<string[]> {
	mkdirSync(out, { recursive: true });

	const files: string[] = [];

	for (const [name, , layout] of cards) {
		const file = `${name}.png`;

		writeFileSync(join(out, file), await drawCard(await layout()));
		files.push(file);
	}

	return files;
}
