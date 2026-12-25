import { describe, expect, it } from 'vitest';
import mark from '#lib/assets/favicon.svg?raw';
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
	performer,
	photo,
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
import { CARD, GUTTER } from '#lib/og/style.ts';
import { coverImage } from './cards';
import { layoutCard } from './render';

/** A box in CARD's units, to a tenth of a pixel. */
type Box = { x: number; y: number; width: number; height: number };

/** The smallest box around a path Satori wrote: its points are absolute x y pairs (M, L and Q). */
function pathBox(d: string): Box {
	const numbers = d.match(/-?\d+(?:\.\d+)?/g)?.map(Number) ?? [];
	const xs = numbers.filter((_, i) => i % 2 === 0);
	const ys = numbers.filter((_, i) => i % 2 === 1);
	const [x, y] = [Math.min(...xs), Math.min(...ys)];

	return { x, y, width: +(Math.max(...xs) - x).toFixed(1), height: +(Math.max(...ys) - y).toFixed(1) };
}

const MARK = `href="data:image/svg+xml;base64,${btoa(mark)}"`;

/**
 * Where a card's SVG puts CardFrame's footer: the mark (the one picture of the site's favicon), and the name and the
 * domain, which are the last two runs of text, so nothing is drawn over them.
 */
function footer(svg: string) {
	const image = svg.split('<image ').find((tag) => tag.includes(MARK)) ?? '';
	const attr = (name: string) => Number(image.match(new RegExp(`(?:^| )${name}="([\\d.]+)"`))?.[1]);

	const [name, domain] = [...svg.matchAll(/<path fill="(#[0-9a-f]{6})" d="([^"]+)"/g)]
		.slice(-2)
		.map(([, fill, d]) => ({ fill, ...pathBox(d) }));

	// Only closing tags after the domain's path.
	const isLast = /^<path [^>]*\/>(?:<\/g>)*<\/svg>$/.test(svg.slice(svg.lastIndexOf('<path ')).trim());

	return { mark: { x: attr('x'), y: attr('y'), width: attr('width'), height: attr('height') }, name, domain, isLast };
}

/** Every card component, with what's on it pushing at the footer: long text, and a picture edge to edge. */
const CARDS: [string, string, () => Promise<string>][] = [
	[
		'ArtistCard',
		'an artist',
		() => layoutCard(ArtistCard, { name: longName, djCount: 4, tracks: [{ title: longName, supports: 3 }] })
	],
	[
		'EventCard',
		'an event over its cover',
		async () =>
			layoutCard(EventCard, {
				...event,
				name: longName,
				cover: {
					src: await coverImage('3lfevent', CARD.width, CARD.height),
					ground: groundOf(defaultCover('3lfevent'))
				}
			})
	],
	['EventCard', 'a cancelled event', () => layoutCard(EventCard, { ...event, cancelled: true })],
	['ChartsCard', 'the charts', () => layoutCard(ChartsCard, charts)],
	['ChartsCard', 'nothing charted', () => layoutCard(ChartsCard, { ...charts, rows: [] })],
	['ShowsCard', 'the next shows', () => layoutCard(ShowsCard, shows)],
	['DjsCard', 'the cities with the most DJs', () => layoutCard(DjsCard, djs)],
	['ArtistsCard', 'the artists', () => layoutCard(ArtistsCard, artists)],
	[
		'MixCard',
		'a mix',
		() =>
			layoutCard(MixCard, {
				title: longName,
				performer: longName,
				line: mixLine(3720, 18),
				cover: avatar,
				tracks: 18,
				waveform
			})
	],
	['PerformerCard', 'a performer', () => layoutCard(PerformerCard, { ...performer, name: longName, waveform })],
	[
		'PressKitCard',
		'a press kit over its photo',
		() => layoutCard(PressKitCard, { performer: { ...performer, name: longName }, headline: longName, photo })
	],
	['SetCard', 'a set', () => layoutCard(SetCard, { ...set, title: longName, dj: longName })],
	['SiteCard', 'the site', () => layoutCard(SiteCard, { listed })],
	['SpaceCard', 'a venue', () => layoutCard(SpaceCard, { ...venue, name: longName })]
];

describe("CardFrame's footer", () => {
	it('is checked on every card', () => {
		const components = Object.keys(import.meta.glob('../../og/cards/*Card.svelte')).map((path) =>
			path.split('/').at(-1)?.replace('.svelte', '')
		);

		expect(new Set(CARDS.map(([component]) => component))).toEqual(new Set(components));
	});

	it('puts the mark, the name and the domain in the same place on every card', async () => {
		const footers = await Promise.all(CARDS.map(async ([, what, layout]) => ({ what, ...footer(await layout()) })));
		const [first] = footers;

		// As CardFrame sets it: the mark in the left gutter, 44 px off the bottom, and the domain against the right one,
		// not past it.
		const rightGap = CARD.width - GUTTER - (first.domain.x + first.domain.width);

		expect(first.mark).toEqual({ x: GUTTER, y: CARD.height - 44 - 40, width: 40, height: 40 });
		expect(rightGap).toBeGreaterThanOrEqual(0);
		expect(rightGap).toBeLessThan(4);

		for (const { what, ...placed } of footers) expect({ what, ...placed }).toEqual({ ...first, what, isLast: true });
	});
});
