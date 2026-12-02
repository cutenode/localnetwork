// The leaf jobs of ci.yml that a pull request's run skips when an earlier run of the same pull request
// passed them on the same inputs (.github/CONTRIBUTING.md#what-ci-runs). A leaf job reads only its
// files, its tools and its runner, and no other job needs what it makes. When one passes on a pull
// request, it saves a few-byte marker in the Actions cache (.github/actions/passed) under the key
// printed here for it, and the changes job looks each key up before anything starts: a hit turns the
// job's output off, as a filter that matched nothing does, and a miss runs it as before.
//
// Never here, whatever their inputs: what reads the base (patch coverage, so the policy job and every
// app's coverage job, the budgets' verdicts, semver, dependency review), the pull request or its
// commits (diagrams, commits), the network (cargo-deny's advisories, the crates.io names lint checks
// on a manifest change, goat's breaking check, the website's verify, e2e, Lighthouse and Docker jobs,
// whose HappyView reads the network's lexicons), fuzzing and the tests that run Hegel's properties,
// which explore new inputs on every run, other-os, CodeQL, and the merge queue and pushes to main.
// Loaded only for this command, as it needs the root's dependencies.
//
//   node tools/queue/cli.ts passes <commit> <runner-file>
//       prints `passes=<JSON>`: the runner <runner-file> describes, and each job's key by its output
import { readFileSync } from 'node:fs';
import { filterPaths } from '../budgets/baseline.ts';
import type { Outcome } from '../budgets/budgets.ts';
import { inputsKey } from '../budgets/key.ts';

/**
 * Each leaf job, by the changes job's output that starts it, and the filters that pick it, which hold
 * the workflow it runs in too.
 */
export const LEAVES = {
	// actionlint and zizmor, offline.
	workflow_lint: ['workflow_lint'],
	// The mix report fixture, which the CLI writes from tracks it synthesizes and the website reads.
	// Its check runs vitest's server project, which loads vite.config.ts, its globalSetup and
	// whatever src/lib/mix imports from the rest of the app: what web_integration holds for the
	// server tests, not only what mix_report starts the job for.
	mix_report: ['mix_report', 'web_integration'],
	// Bombadil's npm ci and type check.
	repo_checks_bombadil: ['repo_checks_bombadil'],
	// Knip, over every file but the Markdown. repo_checks_files, the policy's third filter, adds only
	// Markdown added, deleted or moved, which knip doesn't read.
	repo_checks_knip: ['repo_checks', 'repo_checks_md'],
	// fmt, cargo-shear, clippy, the doctests and the docs, and nothing else: the changes job skips
	// lint, and lint saves its pass, only when it has no commands test, dist plan or crates.io check.
	// The crates' READMEs are their crate docs (`#![doc = include_str!("../README.md")]`), which
	// clippy lints with -D warnings and rustc compiles in, so every Rust job keys on them.
	locallibrary_lint: ['locallibrary', 'locallibrary_md', 'locallibrary_readmes'],
	locallibrary_clippy_windows: ['locallibrary', 'locallibrary_md', 'locallibrary_readmes'],
	locallibrary_msrv: ['locallibrary', 'locallibrary_md', 'locallibrary_readmes']
} satisfies Record<string, string[]>;

export type LeafName = keyof typeof LEAVES;

// What every leaf's tools and wiring come from beyond its own filters: ci.yml, whose filters the
// keys read, the local actions, the pinned Node and Rust, the npm workspace its installs read,
// and how the keys are made.
const SHARED = [
	'.github/workflows/ci.yml',
	'.github/actions/**',
	'.node-version',
	'rust-toolchain.toml',
	'package.json',
	'pnpm-lock.yaml',
	'pnpm-workspace.yaml',
	'patches/**',
	'tools/queue/passes.ts',
	'tools/budgets/{key,baseline}.ts'
];

/** The key `name`'s pass on `commit` is saved under, on the runner `runner` describes. */
export function passKey(commit: string, name: LeafName, runner: string): string {
	return inputsKey(`passed-${name}`, commit, [...LEAVES[name].map(filterPaths), SHARED], runner);
}

/** Runs `passes <commit> <runner-file>`. */
export function run([command, ...args]: string[]): Outcome {
	if (command !== 'passes' || args.length !== 2) {
		return { lines: ['usage: cli.ts passes <commit> <runner-file>'], ok: false };
	}

	// SAFETY: the length is checked just above.
	const [commit, runnerFile] = args as [string, string];
	const image = readFileSync(runnerFile, 'utf8').trim();
	// SAFETY: LEAVES' own keys.
	const keys = (Object.keys(LEAVES) as LeafName[]).map((name) => [name, passKey(commit, name, image)]);

	return { lines: [`passes=${JSON.stringify({ image, ...Object.fromEntries(keys) })}`], ok: true };
}
