// The key a budget job's measurement of a pull request is saved under in the Actions cache, so the
// pull request's next run on the same inputs judges those numbers again instead of building and
// measuring (see benchmarks/README.md). Two runs get the same key only when everything the
// measurement reads is the same: each file of `commit` that ci.yml's FILTERS select, by path, mode
// and blob, and what tools/budgets/runner.sh wrote to <runner-file> about the runner. Loaded only for
// this command, as it needs the root's dependencies. verify keys its steps' passes the same way
// (tools/verify/inputs.ts). A base the job measures itself is saved the same way, under a key that
// also covers the tooling of the commit that measured it (`measured-by`).
//
//   node tools/budgets/cli.ts key <commit> <name> <runner-file> [<measured-by>]
//       prints `key=measured-<name>-<sha256>`
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { type Entry, filterPaths, selecting } from '../ci-filters.ts';
import type { Outcome } from '../outcome.ts';

// What the Rust workspace's measurements read, one set for both jobs: the workspace, its tests and
// fixtures, the Markdown they read and the crates' READMEs (locallibrary_budgets, locallibrary_md,
// locallibrary_readmes); what ships and the tools and actions that measure it (locallibrary_release,
// which leaves out the tests, but the frame test and the fixture are measured too); and the workflow
// that calls the jobs (ci). Each filter holds the workflow its job runs in. A file in more than this
// only costs a measurement, and one left out could reuse a stale one.
const FILTERS = ['locallibrary_budgets', 'locallibrary_release', 'locallibrary_md', 'locallibrary_readmes', 'ci'];

/** Each file of `tree`, a commit or tree, as ls-tree prints it: `<mode> blob <object>\t<path>`. */
export const treeEntries = (tree: string): string[] =>
	execFileSync('git', ['ls-tree', '-r', '--full-tree', '-z', tree], { encoding: 'utf8', maxBuffer: 1 << 28 })
		.split('\0')
		.filter(Boolean);

/**
 * The sha256 of each of `entries` (see treeEntries) whose file one of `globs` selects (each a filter's
 * list, as ci.yml's changes job reads it), and of `outside`: what else the result depends on.
 */
export function entriesKey(entries: string[], globs: Entry[][], outside: string): string {
	const selects = globs.map(selecting);

	const read = entries.filter((entry) => {
		const path = entry.slice(entry.indexOf('\t') + 1);

		return selects.some((select) => select(path));
	});

	return createHash('sha256')
		.update([...read, '', outside].join('\n'))
		.digest('hex');
}

/**
 * `<name>-<sha256>` of every file of `commit` that one of `globs` selects, by path, mode and blob, and
 * of `runner` (entriesKey). ci.yml's pass markers are keyed with it too (tools/queue/passes.ts).
 */
export const inputsKey = (name: string, commit: string, globs: Entry[][], runner: string): string =>
	`${name}-${entriesKey(treeEntries(commit), globs, runner)}`;

/** The key for a measurement named `name` of `commit` on the runner `runner` describes. */
export const measurementKey = (commit: string, name: string, runner: string): string =>
	inputsKey(`measured-${name}`, commit, FILTERS.map(filterPaths), runner);

// What a job reads from its own commit when it measures a base no run measured: the budget tools,
// the actions and the workflow, since it measures the base with its own scripts.
const TOOLING = ['tools/budgets/', '.github/actions/', '.github/workflows/locallibrary-ci.yml'];

/** The files of `commit` that measure a base, as treeEntries lists them. */
const tooling = (commit: string): string[] =>
	treeEntries(commit).filter((entry) => TOOLING.some((path) => entry.slice(entry.indexOf('\t') + 1).startsWith(path)));

const usage = 'usage: cli.ts key <commit> <name> <runner-file> [<measured-by>]';

/**
 * Runs `key <commit> <name> <runner-file> [<measured-by>]`. With `measured-by`, the key of `commit`
 * measured with that commit's tooling: a base the job measures itself.
 */
export function run([command, ...args]: string[]): Outcome {
	if (command !== 'key' || args.length < 3 || args.length > 4) return { lines: [usage], ok: false };

	// SAFETY: the length is checked just above.
	const [commit, name, runnerFile, measuredBy] = args as [string, string, string, string | undefined];
	const runner = readFileSync(runnerFile, 'utf8');
	const outside = measuredBy === undefined ? runner : [runner, 'measured by', ...tooling(measuredBy)].join('\n');

	return { lines: [`key=${measurementKey(commit, name, outside)}`], ok: true };
}
