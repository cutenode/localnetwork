/** A made-up waveform of `n` columns, 0 to 255, for samples and decoration. `seed` shifts its shape. */
export const madeUpWave = (n: number, seed: number, base: number, swing: number) =>
	Array.from({ length: n }, (_, i) =>
		Math.round(base + swing * Math.abs(Math.sin(i / 7 + seed) * Math.cos(i / 31 + seed)))
	);

/**
 * The loudest of `values` from column `from` up to `to`, or the one at `from` when they're less than a column apart, so a
 * column drawn for several keeps their peak. Both are fractional columns, within `values`.
 */
export const peak = (values: number[], from: number, to: number) =>
	Math.max(...values.slice(Math.floor(from), Math.max(Math.floor(from) + 1, Math.floor(to))));

/** `values` in at most `n` columns, each the loudest of the ones it takes, so peaks survive. */
export const resample = (values: number[], n: number) =>
	values.length <= n
		? values
		: Array.from({ length: n }, (_, i) => peak(values, (i * values.length) / n, ((i + 1) * values.length) / n));

/** A made-up mix waveform in its three bands, `n` columns long. */
export const madeUpBands = (n: number) => ({
	low: madeUpWave(n, 1, 40, 200),
	mid: madeUpWave(n, 2, 30, 160),
	high: madeUpWave(n, 3, 20, 120)
});
