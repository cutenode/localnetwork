import { rng } from '#lib/cover/render.ts';

/**
 * The Commodore 64's `10 PRINT CHR$(205.5+RND(1)); : GOTO 10` maze, seeded: tiles `size` cells square, each a diagonal
 * one way or the other, which meet into corridors. For cell `x`, `y`: 1 on a falling diagonal, 2 on a rising one, or 0
 * off its tile's diagonal.
 */
export function maze(seed: number, cols: number, rows: number, size: number): (x: number, y: number) => 0 | 1 | 2 {
	const random = rng(seed);
	const across = Math.ceil(cols / size);
	const tiles = Array.from({ length: across * Math.ceil(rows / size) }, () => random() < 0.5);

	return (x, y) => {
		const [tx, ty] = [Math.floor(x / size), Math.floor(y / size)];
		const [inX, inY] = [x % size, y % size];

		if (tiles[ty * across + tx]) return inX === inY ? 1 : 0;

		return inX === size - 1 - inY ? 2 : 0;
	};
}
