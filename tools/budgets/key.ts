// The key a budget job's measurement of a pull request is saved under in the Actions cache, so the
// pull request's next run on the same inputs judges those numbers again instead of building and
// measuring (see benchmarks/README.md). Two runs get the same key only when everything the
// measurement reads is the same: each file of `commit` that ci.yml's FILTERS select, by path, mode
// and blob, and what tools/budgets/runner.sh wrote to <runner-file> about the runner. Loaded only for
// this command, as it needs the root's dependencies (see baseline.ts).
//
//   node tools/budgets/cli.ts key <commit> <name> <runner-file>
//       prints `key=measured-<name>-<sha256>`
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { filterPaths, selecting } from './baseline.ts';
import type { Outcome } from './budgets.ts';

// What the Rust workspace's measurements read, one set for both jobs: the workspace, its tests and
// fixtures, the Markdown they read and the crates' READMEs (locallibrary_budgets, locallibrary_md,
// locallibrary_readmes); what ships and the tools and actions that measure it (locallibrary_release,
// which leaves out the tests, but the frame test and the fixture are measured too); and the workflow
// that calls the jobs (ci). Each filter holds the workflow its job runs in. A file in more than this
// only costs a measurement, and one left out could reuse a stale one.
const FILTERS = ['locallibrary_budgets', 'locallibrary_release', 'locallibrary_md', 'locallibrary_readmes', 'ci'];

/** The key for a measurement named `name` of `commit` on the runner `runner` describes. */
export function measurementKey(commit: string, name: string, runner: string): string {
	const selects = FILTERS.map((filter) => selecting(filterPaths(filter)));

	// `<mode> <type> <object>\t<path>` for every file of the commit, NUL-separated.
	const tree = execFileSync('git', ['ls-tree', '-r', '--full-tree', '-z', commit], {
		encoding: 'utf8',
		maxBuffer: 1 << 26
	});

	const read = tree.split('\0').filter((entry) => {
		const path = entry.slice(entry.indexOf('\t') + 1);

		return entry !== '' && selects.some((select) => select(path));
	});

	const hash = createHash('sha256')
		.update([...read, '', runner].join('\n'))
		.digest('hex');

	return `measured-${name}-${hash}`;
}

/** Runs `key <commit> <name> <runner-file>`. */
export function run([command, ...args]: string[]): Outcome {
	if (command !== 'key' || args.length !== 3) {
		return { lines: ['usage: cli.ts key <commit> <name> <runner-file>'], ok: false };
	}

	// SAFETY: the length is checked just above.
	const [commit, name, runnerFile] = args as [string, string, string];

	return { lines: [`key=${measurementKey(commit, name, readFileSync(runnerFile, 'utf8'))}`], ok: true };
}
