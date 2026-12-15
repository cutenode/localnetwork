/**
 * Fuzzes the byte parsers with Jazzer.js (libFuzzer for Node), one target in fuzz/ after another, from apps/web:
 *
 *   pnpm fuzz                                   # every target, 30 seconds each
 *   pnpm fuzz --seconds 300 range               # one target, for five minutes
 *   pnpm fuzz range --input fuzz/artifacts/range/crash-…   # replay a crash
 *   pnpm fuzz --coverage                        # replay each corpus once and report what it reaches
 *
 * Jazzer's loader instruments JavaScript only, so esbuild bundles each target to fuzz/build/ first, leaving the
 * packages out. The instrumented code is the bundle, zod (the mix report schema) and image-size, which is what tells
 * the fuzzer an input reached somewhere new. Each target mutates its `seeds` folders, keeps what reaches new code in
 * fuzz/corpus/<target>/ and writes the input of a crash to fuzz/artifacts/<target>/ (all but the seeds ignored by
 * git). Any crash fails the run, after every target has had its turn.
 *
 * --coverage mutates nothing: each target runs its corpus and seeds once with Jazzer's coverage on, and the share of
 * its bundle they reach goes to fuzz/coverage.json, compared first with what that file held (the numbers of the
 * corpus the run started from, which CI keeps beside it). `--markdown <file>` appends the table to a file (CI's
 * $GITHUB_STEP_SUMMARY) instead of printing it. A figure that fell a tenth of a point or more prints a GitHub warning
 * and doesn't fail the run. The table and the warnings come from tools/fuzz/compare.ts, as the Rust fuzz report's do.
 */
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { drops, table, warning } from '../../../tools/fuzz/compare.ts';
import { bundleTargets, type Coverage, type CoverageReport, fuzzTargets, METRICS } from './lib/fuzz.ts';

const { values, positionals } = parseArgs({
	options: {
		seconds: { type: 'string', default: '30' },
		input: { type: 'string' },
		coverage: { type: 'boolean', default: false },
		markdown: { type: 'string' }
	},
	allowPositionals: true
});

const targets = positionals.length ? positionals : fuzzTargets();

await bundleTargets(targets);

// What Jazzer instruments: the bundle, zod (which runs the mix report schema) and image-size. Setting excludes replaces
// its default, node_modules, which would leave those two out. Coverage counts the bundle alone, the code that's ours.
const instrument = (values.coverage ? ['fuzz/build/'] : ['fuzz/build/', '/zod/', '/image-size/']).flatMap((path) => [
	'--includes',
	path
]);

const COVERAGE = 'fuzz/coverage.json';

const coverage: CoverageReport = {};

let failed = 0;

for (const target of targets) {
	const bundle = `fuzz/build/${target}.fuzz.mjs`;
	// SAFETY: every target exports its seed folders as `seeds`.
	const { seeds } = (await import(`../${bundle}`)) as { seeds: string[] };
	const corpus = `fuzz/corpus/${target}`;
	const artifacts = `fuzz/artifacts/${target}/`;
	mkdirSync(corpus, { recursive: true });
	mkdirSync(artifacts, { recursive: true });
	// libFuzzer adds what it finds to the first folder and only reads the others. One file runs once instead.
	const inputs = values.input ? [values.input] : [corpus, ...seeds];
	const limits = values.input || values.coverage ? [] : [`-max_total_time=${values.seconds}`];
	const report = `fuzz/coverage/${target}`;

	const replay = values.coverage
		? ['--mode', 'regression', '--coverage', '--coverage_directory', report, '--coverage_reporters', 'json-summary']
		: [];

	console.log(`${values.coverage ? 'replaying' : 'fuzzing'} ${target}`);

	const { status } = spawnSync(
		'jazzer',
		[
			bundle,
			...inputs,
			'--sync',
			...instrument,
			'--excludes',
			'/@jazzer.js/',
			...replay,
			'--',
			...limits,
			`-artifact_prefix=${artifacts}`
		],
		{ stdio: 'inherit' }
	);

	if (status !== 0) failed++;
	else if (values.coverage) {
		const { total }: { total: Record<keyof Coverage, { pct: number }> } = JSON.parse(
			readFileSync(`${report}/coverage-summary.json`, 'utf8')
		);

		coverage[target] = { lines: total.lines.pct, branches: total.branches.pct, functions: total.functions.pct };
	}
}

if (values.coverage) {
	const kept: CoverageReport | undefined = existsSync(COVERAGE)
		? JSON.parse(readFileSync(COVERAGE, 'utf8'))
		: undefined;

	const intro = "Of each target's bundle, what its corpus reaches, in points since the corpus it started from.";
	const markdown = table(METRICS, coverage, kept, intro).join('\n');

	for (const line of kept ? drops(METRICS, coverage, kept) : []) console.log(warning(line));

	if (values.markdown) appendFileSync(values.markdown, `${markdown}\n`);
	else console.log(markdown);

	writeFileSync(COVERAGE, `${JSON.stringify({ ...kept, ...coverage }, null, '\t')}\n`);
}

if (failed) {
	console.error(`${failed} of ${targets.length} targets crashed: the inputs are in fuzz/artifacts/`);
	process.exit(1);
}
