import type { Mix } from '#lib/types.ts';

/** The mix an address's `param` counts to among `mixes`, from 1, with its position; undefined for none. */
export function nthMix(mixes: Mix[] | undefined, param: string): { mix: Mix; n: number } | undefined {
	const n = Number(param);
	const mix = Number.isInteger(n) && n >= 1 ? mixes?.[n - 1] : undefined;

	return mix && { mix, n };
}
