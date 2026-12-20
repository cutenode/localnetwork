import { assert, describe, expect, it } from 'vitest';
import { avatar, performer, set, venue } from '#lib/og/cards/fixtures.ts';
import { coverPixels } from '#lib/og/cover-pixels.ts';
import MixCard from '#lib/og/cards/MixCard.svelte';
import PerformerCard from '#lib/og/cards/PerformerCard.svelte';
import PressKitCard from '#lib/og/cards/PressKitCard.svelte';
import SetCard from '#lib/og/cards/SetCard.svelte';
import SpaceCard from '#lib/og/cards/SpaceCard.svelte';
import { sampleReport } from '#lib/mix/sample.ts';
import { cardLook } from '#lib/og/pixels.ts';
import type { EventPageView } from '#lib/events.ts';
import { coverImage } from './cards';
import { eventCard } from './event-card';
import { drawMixClip } from './mix-clip';
import { layoutCard } from './render';
import { setCard } from './set-card';
import { partyCard, venueCard } from './space-cards';

const own = { background: '#14213d', accent: '#fca311' };

const mix = { title: 'Late Room', performer: 'Neon Tide', cover: avatar, tracks: 31, waveform: sampleReport.waveform };

const kit = { performer, headline: 'Warehouse techno, all night.', photo: avatar };

/**
 * Each card a record's owner can color, drawn from its props. The press kit's halftone is an SVG, which Satori embeds as
 * a picture, so its ground isn't in the card's markup as text.
 */
const cards = [
	{ name: 'a performer', draw: (colors?: typeof own | null) => layoutCard(PerformerCard, { ...performer, colors }) },
	{ name: 'a mix', draw: (colors?: typeof own | null) => layoutCard(MixCard, { ...mix, line: '58:00', colors }) },
	{ name: 'a set', draw: (colors?: typeof own | null) => layoutCard(SetCard, { ...set, colors }) },
	{ name: 'a venue', draw: (colors?: typeof own | null) => layoutCard(SpaceCard, { ...venue, colors }) },
	{
		name: 'a press kit',
		embedded: true,
		draw: (colors?: typeof own | null) => layoutCard(PressKitCard, { ...kit, performer: { ...performer, colors } })
	}
];

describe('card colors', () => {
	it.each(cards)("leave $name's card as it was when unset", async ({ draw }) => {
		const today = await draw();

		expect(await draw(null)).toBe(today);
		expect(await draw(undefined)).toBe(today);
	});

	it.each(cards)("draw $name's card in its owner's colors", async ({ draw, embedded }) => {
		const drawn = await draw(own);

		expect(drawn).not.toBe(await draw());
		expect(drawn.includes(cardLook(own)?.ground ?? '')).toBe(!embedded);
	});

	it("draw a record's generated cover in them, and only in them", async () => {
		const look = cardLook(own);

		assert(look);
		const { data } = coverPixels('3lfv', 60, 40, own);

		const hex = (at: number) =>
			`#${[...data.subarray(at, at + 3)].map((v) => v.toString(16).padStart(2, '0')).join('')}`;

		const drawn = new Set(Array.from({ length: data.length / 4 }, (_, i) => hex(i * 4)));

		expect(drawn.has(look.ground)).toBe(true);
		expect([...drawn].every((color) => [look.ground, ...look.colors].includes(color))).toBe(true);
		expect(await coverImage('3lfv', 60, 40, own)).not.toBe(await coverImage('3lfv', 60, 40));
	});

	it("change a mix's clip, ground and record all the way round", async () => {
		// Two plays are enough: the colors are in the backdrop under the words, which every frame of the loop draws.
		const report = { ...sampleReport, plays: sampleReport.plays.slice(0, 2), unidentified: [] };
		const plain = await drawMixClip(mix, report);
		const colored = await drawMixClip({ ...mix, colors: own }, report);

		expect(colored.backdrop).toHaveLength(plain.backdrop.length);

		for (const [index, frame] of colored.backdrop.entries()) expect(frame).not.toEqual(plain.backdrop[index]);
	});

	it('give a set, venue, party and event card a new version when they change, and keep it when unset', () => {
		const tracks = [{ trackName: 'Spiral', artists: [{ artistName: 'Kiln' }] }];
		const shownSet = { title: 'Closing', date: '2026-12-05', tracks };
		const place = { name: 'Tresor', address: { locality: 'Berlin', country: 'DE' } };
		const basics = { name: 'Night Shift' };

		const night: Pick<EventPageView, 'name' | 'startsAt' | 'status' | 'venue' | 'lineup'> = {
			name: 'Opening',
			startsAt: '2026-12-05T23:00:00+01:00',
			status: 'scheduled',
			venue: null,
			lineup: []
		};

		const versions = [
			[setCard(shownSet, 'Neon Tide', null), setCard({ ...shownSet, cardColors: own }, 'Neon Tide', null)],
			[venueCard(place, []), venueCard({ ...place, cardColors: own }, [])],
			[partyCard({ basics }, []), partyCard({ basics, cardColors: own }, [])],
			[eventCard('Night Shift', night), eventCard('Night Shift', { ...night, cardColors: own })]
		];

		for (const [unset, colored] of versions) {
			expect(colored?.version).not.toBe(unset?.version);
			expect(unset?.props).not.toHaveProperty('colors', expect.anything());
		}
	});
});
