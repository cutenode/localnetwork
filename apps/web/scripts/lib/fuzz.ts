// What scripts/fuzz.ts bundles and reports: the Jazzer.js targets in fuzz/, and how much of its bundle each target's
// corpus reaches, against what the last replay reached.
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

/** Percentages of a target's bundle its corpus reached. */
export type Coverage = { lines: number; branches: number; functions: number };

/** Each target's coverage, by name, as fuzz/coverage.json keeps it. */
export type CoverageReport = Record<string, Coverage>;

const KINDS = ['lines', 'branches', 'functions'] as const satisfies (keyof Coverage)[];

const percent = (value: number) => `${value.toFixed(2)}%`;

/**
 * The replay's coverage as a Markdown table, with each figure's change since the kept one, and a GitHub warning for
 * each figure that fell. A drop warns rather than fails: new code the corpus hasn't reached yet lowers it too.
 */
export function compareCoverage(kept: CoverageReport, now: CoverageReport) {
	const warnings: string[] = [];

	const rows = Object.entries(now).map(([target, coverage]) => {
		const before = kept[target];

		const cells = KINDS.map((kind) => {
			if (!before) return `${percent(coverage[kind])} (new)`;
			const change = coverage[kind] - before[kind];

			if (change < 0)
				warnings.push(
					`::warning title=Fuzz coverage::${target}: ${kind} fell from ${percent(before[kind])} to ${percent(coverage[kind])}`
				);

			return change
				? `${percent(coverage[kind])} (${change > 0 ? '+' : ''}${change.toFixed(2)})`
				: percent(coverage[kind]);
		});

		return `| ${target} | ${cells.join(' | ')} |`;
	});

	const markdown = [
		'## Fuzz coverage',
		'',
		"Of each target's bundle, what its corpus reaches, and the change since the corpus it started from.",
		'',
		'| Target | Lines | Branches | Functions |',
		'| --- | ---: | ---: | ---: |',
		...rows
	].join('\n');

	return { markdown, warnings };
}
