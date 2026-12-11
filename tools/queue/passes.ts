// The leaf jobs of ci.yml that a pull request's run skips when an earlier run of the same pull request
// passed them on the same inputs (.github/CONTRIBUTING.md#what-ci-runs). A leaf job reads only its
// files, its tools and its runner, and no other job needs what it makes. When one passes on a pull
// request, it saves a few-byte marker in the Actions cache (.github/actions/passed) under the key
// printed here for it, and the changes job looks each key up before anything starts: a hit turns the
// job's output off, as a filter that matched nothing does, and a miss runs it as before.
//
// A merge queue group skips the Hegel coverage job the same way, on a pass its pull request's run
// saved under the group's own key ([`groupPassed`]): the group's commit is what lands, and Hegel's
// floor has to hold on it (LOC-1451), but CI's Hegel tries the same cases on every run, so a pass on
// the same inputs stands for the group. The group can't restore the marker, which is scoped to the
// pull request's merge ref, so it asks GitHub's cache list for it.
//
// Never here, whatever their inputs: what reads the base, but for the Rust coverage job, whose key
// covers the base too (patch coverage, so the policy job and the apps' coverage jobs, the budgets'
// verdicts, semver, dependency review), the pull request or its commits (diagrams, commits), the
// network (cargo-deny's advisories, the crates.io names lint checks on a manifest change, goat's
// breaking check, the website's verify, e2e, Lighthouse and Docker jobs, whose HappyView reads the
// network's lexicons), fuzzing, other-os, CodeQL, the rest of the merge queue and pushes to main.
// Loaded only for these commands, as they need the root's dependencies.
//
//   node tools/queue/cli.ts passes <commit> <runner-file>
//       prints `passes=<JSON>`: the runner <runner-file> describes, and each job's key by its output
//   node tools/queue/cli.ts group-passed <name> <commit> <runner-file>
//       prints `passed=true` when the group's pull request saved a pass for <name> under the key of
//       <commit>, and `passed=false` otherwise
import { readFileSync } from 'node:fs';
import { filterPaths } from '../budgets/baseline.ts';
import type { Outcome } from '../budgets/budgets.ts';
import { inputsKey } from '../budgets/key.ts';
import type { Get } from './windows.ts';

/**
 * Each leaf job, by the changes job's output that starts it, and the filters that pick it, which hold
 * the workflow it runs in too.
 */
export const LEAVES = {
	// actionlint and zizmor, offline.
	workflow_lint: ['workflow_lint'],
	// The mix report fixture, which the CLI writes from tracks it synthesizes and the website reads.
	// Its filter holds every file its check loads, which jobs.test.ts walks the imports for.
	mix_report: ['mix_report'],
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
	locallibrary_msrv: ['locallibrary', 'locallibrary_md', 'locallibrary_readmes'],
	// The Hegel properties alone under coverage, from the build's archive, and the totals check against
	// .cargo/config.toml's floors (tools/coverage). The coverage job only puts its totals in the summary.
	locallibrary_hegel: ['locallibrary', 'locallibrary_md', 'locallibrary_readmes', 'locallibrary_coverage'],
	// The test shards and the coverage job, one pass the coverage job saves: it merges the shards'
	// profiles, so the shards can't skip without it. Its patch coverage reads the base too (passKey).
	locallibrary_tests: ['locallibrary', 'locallibrary_md', 'locallibrary_readmes', 'locallibrary_coverage']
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
	const globs = [...LEAVES[name].map(filterPaths), SHARED];
	// The patch coverage diffs against the base the merge commit sits on, its first parent, so the
	// same files of that count too. A change on main to anything else leaves the pass standing.
	const base = name === 'locallibrary_tests' ? `\nbase ${inputsKey('base', `${commit}^1`, globs, '')}` : '';

	return inputsKey(`passed-${name}`, commit, globs, `${runner}${base}`);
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

/** A merge queue group: its repository, `owner/name`, and its branch, which names its pull request. */
export type Group = { repo: string; headRef: string };

/** Why a group's job has to run, or the merge ref whose pass stands in for it. */
export type Verdict = { passed: false; why: string } | { passed: true; ref: string };

/**
 * Whether the pull request `group` lands saved a pass under `key`, the group's own. Only a pull
 * request from this repository counts: a fork's run is its own workflow, which could save any key.
 */
export function groupPassed(key: string, { repo, headRef }: Group, get: Get): Verdict {
	const number = /\/pr-(\d+)-[0-9a-f]+$/.exec(headRef)?.[1];

	if (number === undefined) return { passed: false, why: `${headRef} names no pull request` };

	const ref = `refs/pull/${number}/merge`;

	try {
		// SAFETY: GitHub's pull request object.
		const pull = JSON.parse(get(`pulls/${number}`)) as { head: { repo: { full_name: string } | null } };

		if (pull.head.repo?.full_name !== repo) return { passed: false, why: `#${number} is from a fork` };

		// SAFETY: GitHub's listing of the Actions caches, whose key parameter matches a prefix.
		const { actions_caches: caches } = JSON.parse(get(`actions/caches?key=${key}&ref=${encodeURIComponent(ref)}`)) as {
			actions_caches: { key: string; ref: string }[];
		};

		const found = caches.some((cache) => cache.key === key && cache.ref === ref);

		return found ? { passed: true, ref } : { passed: false, why: `#${number} saved no pass under ${key}` };
	} catch (error) {
		return { passed: false, why: `asking GitHub failed: ${String(error)}` };
	}
}
