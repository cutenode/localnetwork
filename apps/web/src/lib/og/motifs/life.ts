import { rng } from '#lib/cover/render.ts';

/**
 * Conway's Game of Life on a `cols`×`rows` grid that wraps at its edges, from a seeded soup a third alive, run
 * `generations` times. Each cell gets how many generations ago it was last alive: 0 for alive now, up to `generations`
 * for never, so what moved (gliders, blinkers) leaves a trail behind it.
 */
export const life = (seed: number, cols: number, rows: number, generations: number): Uint8Array =>
	lifeRun(seed, cols, rows, generations, 1)[0];

/** life, and the `count` - 1 generations after it, a grid each. */
export function lifeRun(seed: number, cols: number, rows: number, generations: number, count: number): Uint8Array[] {
	const random = rng(seed);
	let cells = Uint8Array.from({ length: cols * rows }, () => (random() < 0.33 ? 1 : 0));
	const since = cells.map((alive) => (alive ? 0 : generations));
	const run: Uint8Array[] = [];

	for (let g = 0; ; g++) {
		if (g >= generations) run.push(since.slice());

		if (run.length === count) return run;
		const next = new Uint8Array(cells.length);

		for (let y = 0; y < rows; y++) {
			for (let x = 0; x < cols; x++) {
				let around = 0;

				for (let dy = -1; dy <= 1; dy++) {
					for (let dx = -1; dx <= 1; dx++) {
						if (dx || dy) around += cells[((y + dy + rows) % rows) * cols + ((x + dx + cols) % cols)];
					}
				}

				const i = y * cols + x;
				next[i] = around === 3 || (around === 2 && cells[i]) ? 1 : 0;
			}
		}

		cells = next;
		cells.forEach((alive, i) => {
			if (alive) since[i] = 0;
			else if (since[i] < generations) since[i]++;
		});
	}
}
