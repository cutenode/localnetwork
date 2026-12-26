// The jobs a pull request's change to a reusable workflow, or to cargo's config, can fail
// (LOC-1462). ci.yml's filters list locallibrary-ci.yml and .cargo/config.toml for every Rust job,
// and web-ci.yml for every web job, so one edited step started them all: #974 added a step to the
// Hegel and coverage jobs and ran fuzzing, semver and the rest too, and #984 changed a line only
// main reads and ran every web job.
//
// For a call whose wiring files a pull request changes, this prints the call's filters that the
// rest of the change matches, and the outputs of the jobs whose definitions changed: the scope step
// runs what those start. Comments don't count (the files are compared parsed), nor do steps and
// values only a push to main reads. A change to the workflow's triggers, inputs, env, defaults or
// permissions, to a job's `needs`, a new job, or to what cargo reads from its config prints nothing,
// so the filters decide as before. Loaded only for this command, as it needs the root's
// dependencies.
//
//   node tools/queue/cli.ts wiring <base> <head>
//       prints `<call>={"filters":[...],"jobs":[...]}` for each call it narrows
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { parse as parseToml } from 'smol-toml';
import { isScalar, parse, parseDocument, visit } from 'yaml';
import { filterPaths, selecting } from '../ci-filters.ts';
import type { Json } from '../linear/graphql.ts';
import type { Outcome } from '../outcome.ts';

/** A call's wiring: its workflow, cargo's config if it reads it, and the jobs in the workflow, by the changes job's outputs that start each one. */
type Wiring = { workflow: string; config: string | undefined; jobs: Record<string, string[]> };

type JsonMap = { [key: string]: Json };

/** A workflow: its jobs by id, and the rest. */
type Workflow = JsonMap & { jobs?: Record<string, JsonMap> };

// The changes job's outputs each job runs on. Ones that only run beside others (the build, fuzz
// targets, a report) start what reads them. other-os, its macOS jobs and the HappyView deploy start
// nothing: a pull request runs other-os on labels alone, and never deploys.
const TESTS = 'locallibrary_tests';

export const CALLS = {
	locallibrary: {
		workflow: '.github/workflows/locallibrary-ci.yml',
		config: '.cargo/config.toml',
		jobs: {
			// Its steps run on `linux`, as the build and budgets jobs do.
			lint: ['locallibrary_linux', 'locallibrary_lint'],
			'clippy-windows': ['locallibrary_clippy_windows'],
			build: [TESTS, 'locallibrary_hegel', 'locallibrary_budgets'],
			test: [TESTS],
			budgets: ['locallibrary_budgets'],
			'release-budgets': ['locallibrary_release'],
			signing: ['locallibrary_signing'],
			// The coverage job waits for it and reads its profiles.
			hegel: ['locallibrary_hegel', TESTS],
			'fuzz-targets': ['locallibrary_fuzz'],
			fuzz: ['locallibrary_fuzz'],
			'fuzz-coverage': ['locallibrary_fuzz'],
			coverage: [TESTS],
			'other-os': [],
			macos: [],
			'macos-lost': [],
			'macos-retry': [],
			msrv: ['locallibrary_msrv'],
			deny: ['locallibrary_deny'],
			semver: ['locallibrary_semver']
		}
	},
	web: {
		workflow: '.github/workflows/web-ci.yml',
		config: undefined,
		jobs: {
			verify: ['web_verify'],
			stories: ['web_verify'],
			happyview: ['web_verify'],
			docs: ['web_docs'],
			'happyview-deploy': [],
			'coverage-shard': ['web_integration'],
			integration: ['web_integration'],
			e2e: ['web_e2e'],
			lighthouse: ['web_lighthouse'],
			docker: ['web_docker'],
			fuzz: ['web_fuzz'],
			report: ['web_integration']
		}
	}
} satisfies Record<string, Wiring>;

// A condition only a push to main meets.
const MAIN_ONLY = /^\s*(?:github\.event_name == 'push'|github\.ref == 'refs\/heads\/main')(?:\s*&&[^|]*)?$/;

// `${{ <main only> && <main's value> || <the rest's> }}`: what a pull request reads is the last.
const MAIN_VALUE =
	/^\$\{\{\s*(github\.event_name == 'push'|github\.ref == 'refs\/heads\/main')\s*&&.*\|\|\s*(.+?)\s*\}\}$/;

const unwrapped = (condition: string) => condition.replace(/^\$\{\{\s*|\s*\}\}$/g, '');

/** A workflow's text as a pull request's run reads it: no steps only main runs, and main's side of a value left out. */
function forPullRequests(text: string): Workflow {
	const doc = parseDocument(text);

	visit(doc, {
		Map: (_, map) => {
			const condition = map.get('if', true);

			return isScalar(condition) && MAIN_ONLY.test(unwrapped(String(condition.value))) ? visit.REMOVE : undefined;
		},
		Scalar: (_, scalar) => {
			const value = MAIN_VALUE.exec(String(scalar.value))?.[2];

			if (value !== undefined) scalar.value = value;
		}
	});

	// SAFETY: the repository's own workflows, YAML that actionlint checks: plain data, with a map of jobs.
	return (doc.toJS() ?? {}) as Workflow;
}

/** The outputs of the jobs that differ from `before` to `after`, or undefined when anything else does. */
export function changedJobs(before: string, after: string, jobs: Wiring['jobs']): string[] | undefined {
	const { jobs: old = {}, ...oldRest } = forPullRequests(before);
	const { jobs: now = {}, ...newRest } = forPullRequests(after);

	if (!isDeepStrictEqual(oldRest, newRest)) return undefined;

	const ids = [...new Set([...Object.keys(old), ...Object.keys(now)])];
	const changed = ids.filter((id) => !isDeepStrictEqual(old[id], now[id]));
	const outputs = changed.map((id) => (isDeepStrictEqual(old[id]?.needs, now[id]?.needs) ? jobs[id] : undefined));

	const known = outputs.filter((each): each is string[] => each !== undefined);

	if (known.length < outputs.length) return undefined;

	return [...new Set(known.flat())].toSorted((a, b) => a.localeCompare(b));
}

/** The filters whose outputs a call's narrowing replaces: its own, by their names. */
const callFilters = (call: string, names: string[]) =>
	names.filter((name) => name === call || name.startsWith(`${call}_`));

/** Whether `filter` selects one of `files`, taking its globs for files changed in certain ways as any change. */
function reaches(filter: string, files: string[]) {
	const selects = selecting(
		filterPaths(filter).flatMap((entry) => (entry instanceof Object ? Object.values(entry) : [entry]))
	);

	return files.some((file) => selects(file));
}

/** A file at a commit, or undefined where it doesn't exist. */
export type Show = (commit: string, file: string) => string | undefined;

/** A call's narrowing: its filters the rest of the change matches, and the outputs of the jobs whose definitions changed. */
export type Narrowed = { filters: string[]; jobs: string[] };

/** How each call whose wiring `files` (changed from `base` to `head`) change narrows. */
export function narrowed(
	files: string[],
	filters: string[],
	base: string,
	head: string,
	show: Show
): Record<string, Narrowed> {
	return Object.fromEntries(
		Object.entries(CALLS).flatMap(([call, { workflow, config, jobs }]) => {
			const wiring = [workflow, config].filter((file) => file !== undefined && files.includes(file));
			const rest = files.filter((file) => !wiring.includes(file));

			if (wiring.length === 0) return [];

			if (config !== undefined && wiring.includes(config)) {
				const [old, now] = [base, head].map((commit) => parseToml(show(commit, config) ?? ''));

				if (!isDeepStrictEqual(old, now)) return [];
			}

			const outputs = wiring.includes(workflow)
				? changedJobs(show(base, workflow) ?? '', show(head, workflow) ?? '', jobs)
				: [];

			if (outputs === undefined) return [];

			return [[call, { filters: callFilters(call, filters).filter((filter) => reaches(filter, rest)), jobs: outputs }]];
		})
	);
}

const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 28 });

export const show: Show = (commit, file) => {
	try {
		return git('show', `${commit}:${file}`);
	} catch {
		return undefined;
	}
};

/** The filter step's filter names in ci.yml. */
export const filterNames = (text: string) => {
	// SAFETY: ci.yml is the repository's own workflow, and tools/policy/workflows.rego checks its shape.
	const workflow = parse(text) as { jobs: { changes: { steps: { id?: string; with: { filters: string } }[] } } };
	const filters = workflow.jobs.changes.steps.flatMap((step) => (step.id === 'filter' ? [step.with.filters] : []));

	// SAFETY: a YAML map of filter names to lists of globs.
	return Object.keys(parse(filters.join('\n')) as Record<string, Json>);
};

/** Runs `wiring <base> <head>`. */
export function run([command, ...args]: string[]): Outcome {
	if (command !== 'wiring' || args.length !== 2) return { lines: ['usage: cli.ts wiring <base> <head>'], ok: false };

	// SAFETY: the length is checked just above.
	const [base, head] = args as [string, string];
	const files = git('diff', '--name-only', '-z', base, head).split('\0').filter(Boolean);
	const calls = narrowed(files, filterNames(readFileSync('.github/workflows/ci.yml', 'utf8')), base, head, show);

	return { lines: Object.entries(calls).map(([call, outputs]) => `${call}=${JSON.stringify(outputs)}`), ok: true };
}
