// What scripts/fuzz.ts bundles and measures: the Jazzer.js targets in fuzz/, and how much of its bundle each target's
// corpus reaches. tools/fuzz/compare.ts compares that with what the last replay reached.
import { readdirSync } from 'node:fs';
import { build, type Metafile } from 'esbuild';

/** Every target in fuzz/, by name: `range` for fuzz/range.fuzz.ts. */
export const fuzzTargets = () =>
	readdirSync('fuzz')
		.filter((file) => file.endsWith('.fuzz.ts'))
		.map((file) => file.slice(0, -'.fuzz.ts'.length));

/**
 * Bundles each target to `<outdir>/<target>.fuzz.mjs`, leaving the packages out: Jazzer's loader instruments
 * JavaScript only. The metafile names the files each bundle took in.
 */
export async function bundleTargets(targets: string[], outdir = 'fuzz/build'): Promise<Metafile> {
	const { metafile } = await build({
		entryPoints: targets.map((target) => `fuzz/${target}.fuzz.ts`),
		outdir,
		outExtension: { '.js': '.mjs' },
		bundle: true,
		platform: 'node',
		format: 'esm',
		packages: 'external',
		metafile: true,
		logLevel: 'warning'
	});

	return metafile;
}

/** What Jazzer's json-summary gives for a target's bundle, in the order the table shows them. */
export const METRICS = ['lines', 'branches', 'functions'] as const;

/** Percentages of a target's bundle its corpus reached. */
export type Coverage = Record<(typeof METRICS)[number], number>;

/** Each target's coverage, by name, as fuzz/coverage.json keeps it. */
export type CoverageReport = Record<string, Coverage>;
