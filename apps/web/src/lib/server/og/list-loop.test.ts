import { imageSize } from 'image-size';
import { describe, expect, it } from 'vitest';
import { blipsOf } from '#lib/og/cards/DjsCard.svelte';
import { stretchesOf } from '#lib/og/cards/ArtistsCard.svelte';
import { artists, charts, djs, longName, shows } from '#lib/og/cards/fixtures.ts';
import { titleSize } from '#lib/og/fit.ts';
import { type ListCardProps, LOOP_FRAMES } from '#lib/og/cards/list.ts';
import { CARD, SERVED } from '#lib/og/style.ts';
import { FPS } from './clips';
import { LIST_CARDS, type ListPage } from './list-cards';
import { drawListLoop } from './list-loop';
import { layoutCard, renderCard } from './render';

const PAGES: [ListPage, ListCardProps][] = [
	['charts', charts],
	['artists', artists],
	['djs', djs],
	['shows', shows]
];

/**
 * The backdrop image Satori inlines in a card's SVG, and the SVG without it: the card's words, rules and footer. Satori
 * also defines an empty mask for each of the backdrop's colors, which are left out with it.
 */
function split(svg: string) {
	const backdrop = /<image[^>]*href="data:image\/svg\+xml;utf8,([^"]*data-backdrop[^"]*)"[^>]*\/>/.exec(svg)!;

	const words = svg
		.replace(backdrop[0], '')
		.replaceAll(/<mask id="[^"]*"><rect x="0" y="0" width="0"[^>]*\/><\/mask>/g, '');

	return { words, backdrop: backdrop[1] };
}

/** Whether two PNGs are the same, compared as bytes: a deep toEqual of a whole card's takes seconds. */
const same = (a: Uint8Array, b: Uint8Array) => Buffer.compare(a, b) === 0;

describe.each(PAGES)("the %s page's card", (page, props) => {
	const { card } = LIST_CARDS[page];

	it.each([
		['its rows', props.rows],
		['two rows', props.rows.slice(0, 2)],
		['one row with no share, note or count', [{ ...props.rows[0], note: null, detail: null, share: null }]],
		['no rows', []]
	])('draws %s', async (_case, rows) => {
		expect(imageSize(await renderCard(card, { ...props, rows }))).toMatchObject({ type: 'png', ...SERVED });
	});

	it('keeps its words still while only its backdrop moves, every frame', async () => {
		const first = split(await layoutCard(card, props));
		const backdrops = new Set([first.backdrop]);

		for (let frame = 1; frame < LOOP_FRAMES; frame++) {
			const { words, backdrop } = split(await layoutCard(card, { ...props, frame }));

			// Compared with ===: a failing toBe diffs the two SVGs, which on one line this long takes minutes.
			expect(words === first.words, `words moved at frame ${frame}`).toBe(true);
			backdrops.add(backdrop);
		}

		expect(backdrops.size).toBeGreaterThan(LOOP_FRAMES / 2);
	}, 120_000);

	it('comes round seamlessly: its last frame leads to its first', async () => {
		const [start, partway, round] = await Promise.all(
			[0, LOOP_FRAMES / 4, LOOP_FRAMES].map((frame) => renderCard(card, { ...props, frame }, CARD.width))
		);

		expect(same(round, start)).toBe(true);
		expect(same(partway, start)).toBe(false);
	});

	it('loops as its card for 2 s, each frame the card drawn at it', async () => {
		const clip = await drawListLoop(page, props);
		const [{ png, secs }] = clip.frames;
		const frames = clip.sweep?.frames ?? [];

		expect(clip.frames).toHaveLength(1);
		expect(secs).toBe(2);
		expect(clip.backdrop).toEqual([png]);
		expect(clip.sweep).toMatchObject({ x: 0, y: 0 });
		expect(frames).toHaveLength(2 * FPS);
		expect(same(png, await renderCard(card, props, CARD.width))).toBe(true);
		expect(same(frames[18], await renderCard(card, { ...props, frame: 18 }, CARD.width))).toBe(true);
	}, 120_000);
});

it("stands each of the charts' top three on a block as tall as its share", async () => {
	const level = charts.rows.map((row) => ({ ...row, share: 1 }));
	const { card } = LIST_CARDS.charts;

	expect(await layoutCard(card, { ...charts, rows: level })).not.toBe(await layoutCard(card, charts));
});

describe("Find DJs' radar", () => {
	it('has a blip for each city it lists and no others, each as big as its share', () => {
		const blips = blipsOf(djs.rows);

		expect(blips).toHaveLength(djs.rows.length);
		expect(blips.map(({ r }) => r)).toEqual(blips.map(({ r }) => r).toSorted((a, b) => b - a));
		expect(blipsOf([])).toEqual([]);
	});

	it('draws new blips when the cities change', async () => {
		const { card } = LIST_CARDS.djs;
		const moved = djs.rows.map((row, i) => ({ ...row, share: i ? 1 : 0.1 }));

		expect(split(await layoutCard(card, { ...djs, rows: moved })).backdrop).not.toBe(
			split(await layoutCard(card, djs)).backdrop
		);
	});
});

describe("the Artists page's mix", () => {
	/** Names whose generated colors clash with the one before, and a long one, with shares that shrink. */
	const names = ['Ferrule', 'Mira Okonkwo', ...Array.from({ length: 40 }, (_, i) => `Artist ${i}`), longName];

	const rowsOf = (list: string[]) =>
		list.map((name, i) => ({ ...artists.rows[0], lead: String(i + 1), name, share: 1 / (i + 1) }));

	it('never draws two stretches side by side in the same color', () => {
		for (let i = 0; i + 5 <= names.length; i++) {
			const stretches = stretchesOf(rowsOf(names.slice(i, i + 5)));

			for (const { edge, body } of stretches) expect(edge).not.toBe(body);

			for (const [k, { edge, body }] of stretches.slice(1).entries()) {
				expect([edge, body]).not.toContain(stretches[k].edge);
				expect([edge, body]).not.toContain(stretches[k].body);
			}
		}
	});

	it('gives every name room for one line, the fifth too, within the mix', () => {
		const stretches = stretchesOf(artists.rows);
		const last = stretches.at(-1)!;

		for (const [i, { w }] of stretches.entries()) {
			expect(titleSize(artists.rows[i].name, { width: w * 10 - 14, lines: 1, max: 18, min: 17 })).toBe(18);
		}

		expect(last.x + last.w).toBeLessThanOrEqual(113);
	});

	it('keeps names too long for the mix inside it', () => {
		const last = stretchesOf(rowsOf(Array.from({ length: 5 }, () => longName))).at(-1)!;

		expect(last.x + last.w).toBeLessThanOrEqual(113);
	});

	it('gives a short or empty name beside long ones room for its words', () => {
		for (const short of ['Kiln', '']) {
			const stretches = stretchesOf(rowsOf([longName, longName, longName, longName, short]));

			for (const { w } of stretches) expect(w * 10 - 14).toBeGreaterThan(0);
		}
	});
});
