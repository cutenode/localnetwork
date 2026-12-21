import { describe, expect, it } from 'vitest';
import { drawList, itDrawsAListCard } from '#lib/testing/list-card.ts';
import { addLight, COLS, lookOf, ROWS } from '../pixels.ts';
import { shows } from './fixtures.ts';
import { LOOP_FRAMES } from './list.ts';
import ShowsCard, { stageLights } from './ShowsCard.svelte';

describe("the Shows page's bill", () => {
	itDrawsAListCard(ShowsCard, shows);

	it('bills the first three nights in order with their dates, and the fourth and fifth on one line', async () => {
		const { words } = await drawList(ShowsCard, shows);
		const [first, second, third, fourth, fifth] = shows.rows;

		for (const row of [first, second, third]) expect(words).toContain(`${row.lead.toUpperCase()} ${row.name}`);

		expect(words.indexOf(first.name)).toBeLessThan(words.indexOf(second.name));
		expect(words.indexOf(second.name)).toBeLessThan(words.indexOf(third.name));
		expect(words).toContain(`${fourth.name} · ${fifth.name}`);
	});

	it('lights the crossing of its two beams with their two colors added, and nothing else in a third color', () => {
		const { colors } = lookOf(shows.title);
		const drawn = new Set<string>();

		for (let frame = 0; frame < LOOP_FRAMES; frame += 6) {
			const paint = stageLights(shows.title, frame);

			for (let y = 0; y < ROWS; y++) {
				for (let x = 0; x < COLS; x++) drawn.add(paint(x, y)?.[0] ?? 'none');
			}
		}

		expect([...drawn].toSorted()).toEqual([colors[0], colors[1], addLight(colors[0], colors[1]), 'none'].toSorted());
	});
});
