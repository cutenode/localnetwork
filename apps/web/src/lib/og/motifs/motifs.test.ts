import { describe, expect, it } from 'vitest';
import { automaton } from './automaton';
import { lifeRun } from './life';
import { maze } from './maze';

describe('life', () => {
	const life = (seed: number, cols: number, rows: number, generations: number) =>
		lifeRun(seed, cols, rows, generations, 1)[0];

	it('leaves some cells alive and trails behind what moved, none older than the run', () => {
		const since = life(7, 24, 16, 30);

		expect(since).toHaveLength(24 * 16);
		expect(Math.max(...since)).toBeLessThanOrEqual(30);
		expect(since.some((age) => age === 0)).toBe(true);
		expect(since.some((age) => age > 0 && age < 30)).toBe(true);
	});

	it("follows Conway's rules: born on three neighbors, kept on two or three", () => {
		const rows = (since: Uint8Array) =>
			Array.from({ length: 8 }, (_, y) =>
				Array.from(since.slice(y * 8, y * 8 + 8), (age) => (age ? '.' : '#')).join('')
			);

		expect(rows(life(7, 8, 8, 4))).toMatchInlineSnapshot(`
			[
			  "...#..#.",
			  "...####.",
			  "........",
			  "....#...",
			  "...###..",
			  "..#...#.",
			  "...##...",
			  "..#.#.#.",
			]
		`);
	});

	it('draws the same grid from the same seed, and another from another', () => {
		expect(life(3, 30, 20, 12)).toEqual(life(3, 30, 20, 12));
		expect(life(3, 30, 20, 12)).not.toEqual(life(4, 30, 20, 12));
	});

	it('runs on a generation at a time from where life settles', () => {
		const run = lifeRun(7, 24, 16, 30, 3);
		const alive = (since: Uint8Array) => since.map((age) => (age ? 0 : 1));

		expect(run).toHaveLength(3);
		expect(run[0]).toEqual(life(7, 24, 16, 30));
		expect(alive(run[2])).toEqual(alive(life(7, 24, 16, 32)));
		expect(run[2]).not.toEqual(run[0]);
	});
});

describe('automaton', () => {
	it('grows rule 90 from one seed into Sierpinski’s triangle', () => {
		const cells = automaton(90, [4], 9, 4);
		const rows = Array.from({ length: 4 }, (_, y) => Array.from(cells.slice(y * 9, y * 9 + 9)).join(''));

		expect(rows).toEqual(['000010000', '000101000', '001000100', '010101010']);
	});

	it('reads its neighbors left to right, so rule 30 grows lopsided', () => {
		const cells = automaton(30, [4], 9, 3);

		expect(Array.from(cells.slice(18)).join('')).toBe('001100100');
	});

	it('treats past the edges as dead', () => {
		const cells = automaton(254, [2], 3, 2);

		expect(Array.from(cells.slice(3))).toEqual([0, 1, 1]);
	});
});

describe('maze', () => {
	it('draws each tile as one diagonal, falling or rising', () => {
		const at = maze(11, 12, 12, 4);

		for (let ty = 0; ty < 3; ty++) {
			for (let tx = 0; tx < 3; tx++) {
				const tile = Array.from({ length: 16 }, (_, i) => at(tx * 4 + (i % 4), ty * 4 + Math.floor(i / 4)));
				const drawn = tile.filter(Boolean);

				expect(drawn).toHaveLength(4);
				expect(new Set(drawn).size).toBe(1);
				expect(tile[drawn[0] === 1 ? 0 : 3]).toBe(drawn[0]);
			}
		}
	});

	it('lays the same maze from the same seed', () => {
		const [a, b] = [maze(5, 20, 20, 5), maze(5, 20, 20, 5)];

		expect(Array.from({ length: 400 }, (_, i) => a(i % 20, Math.floor(i / 20)))).toEqual(
			Array.from({ length: 400 }, (_, i) => b(i % 20, Math.floor(i / 20)))
		);
	});

	it('flips about three tiles in ten through a loop, each back before it ends', () => {
		const at = maze(5, 200, 200, 5);
		const tiles = (t: number) => Array.from({ length: 40 * 40 }, (_, i) => at((i % 40) * 5, Math.floor(i / 40) * 5, t));
		const start = tiles(0);
		const flipped = new Set<number>();

		for (let k = 0; k < 48; k++) tiles(k / 48).forEach((wall, i) => wall !== start[i] && flipped.add(i));

		expect(flipped.size / start.length).toBeCloseTo(0.3, 1);
		expect(tiles(0.99)).toEqual(start);
		expect(tiles(0.3)).not.toEqual(start);
	});
});
