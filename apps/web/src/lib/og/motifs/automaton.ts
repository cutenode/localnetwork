/**
 * An elementary cellular automaton (Wolfram's rules 0 to 255) `cols` wide, run for `rows` generations from a first row
 * alive only at `seeds`, without wrapping at the edges. Each cell is alive (1) or not (0), row by row.
 */
export function automaton(rule: number, seeds: number[], cols: number, rows: number): Uint8Array {
	const cells = new Uint8Array(cols * rows);

	for (const x of seeds) cells[x] = 1;

	for (let y = 1; y < rows; y++) {
		for (let x = 0; x < cols; x++) {
			const above = (dx: number) => cells[(y - 1) * cols + x + dx];
			const left = x ? above(-1) : 0;
			const right = x < cols - 1 ? above(1) : 0;
			cells[y * cols + x] = (rule >> ((left << 2) | (above(0) << 1) | right)) & 1;
		}
	}

	return cells;
}
