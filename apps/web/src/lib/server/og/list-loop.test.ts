import { imageSize } from 'image-size';
import { describe, expect, it } from 'vitest';
import ChartsCard, { LOOP_FRAMES } from '#lib/og/cards/ChartsCard.svelte';
import { charts } from '#lib/og/cards/fixtures.ts';
import { CARD, SERVED } from '#lib/og/style.ts';
import { FPS } from './clips';
import { drawListLoop } from './list-loop';
import { layoutCard, renderCard } from './render';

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

describe("the charts' podium card", () => {
	it.each([
		['the top five', charts.rows],
		['two rows', charts.rows.slice(0, 2)],
		['one row with no share', [{ ...charts.rows[0], note: null, detail: null, share: null }]],
		['nothing played', []]
	])('draws %s', async (_case, rows) => {
		expect(imageSize(await renderCard(ChartsCard, { ...charts, rows }))).toMatchObject({ type: 'png', ...SERVED });
	});

	it('stands each of the top three on a block as tall as its share', async () => {
		const level = charts.rows.map((row) => ({ ...row, share: 1 }));

		expect(await layoutCard(ChartsCard, { ...charts, rows: level })).not.toBe(await layoutCard(ChartsCard, charts));
	});

	it('keeps its words still while only the confetti falls, every frame', async () => {
		const first = split(await layoutCard(ChartsCard, charts));
		const backdrops = new Set([first.backdrop]);

		for (let frame = 1; frame < LOOP_FRAMES; frame++) {
			const { words, backdrop } = split(await layoutCard(ChartsCard, { ...charts, frame }));

			expect(words).toBe(first.words);
			backdrops.add(backdrop);
		}

		expect(backdrops.size).toBe(LOOP_FRAMES);
	}, 60_000);

	it('comes round seamlessly: its last frame leads to its first', async () => {
		const [start, middle, round] = await Promise.all(
			[0, LOOP_FRAMES / 2, LOOP_FRAMES].map((frame) => renderCard(ChartsCard, { ...charts, frame }, CARD.width))
		);

		expect(same(round, start)).toBe(true);
		expect(same(middle, start)).toBe(false);
	});
});

it('draws the charts loop as their card for 2 s, each frame the card drawn at it', async () => {
	const clip = await drawListLoop(charts);
	const [{ png, secs }] = clip.frames;

	expect(clip.frames).toHaveLength(1);
	expect(secs).toBe(2);
	expect(clip.sweep).toMatchObject({ x: 0, y: 0 });
	expect(clip.sweep.frames).toHaveLength(2 * FPS);
	expect(same(png, await renderCard(ChartsCard, charts, CARD.width))).toBe(true);
	expect(same(clip.sweep.frames[18], await renderCard(ChartsCard, { ...charts, frame: 18 }, CARD.width))).toBe(true);
}, 60_000);
