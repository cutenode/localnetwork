// patch.ts's check over one project's tests for what the branch changes, as CI's patch-coverage step
// runs it over the project's whole suite. The pre-push hook and `pnpm verify:changed` run it:
//
//   node tools/coverage/cli.ts changed <project> [--base <ref>]
//
// A TypeScript project runs the script CI measures its coverage with, under Vitest's --changed: only
// the tests that import a file the branch changed since it left --base (origin/main by default) run, and the report
// holds the changed files alone. The thresholds are off, since they hold the whole suite's total,
// which CI checks. `rust` runs, under cargo-llvm-cov and with its own build, the tests of the crates
// the branch changes and of every crate that depends on them, since CI's run over the whole workspace
// counts a line their tests reach. A change ci.yml's locallibrary filter selects outside every crate
// (Cargo.lock, the workspace's Cargo.toml, .cargo/, the files the tests read) runs the whole workspace.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { parseArgs } from 'node:util';
import { filterPaths, selecting } from '../ci-filters.ts';
import type { Outcome } from '../outcome.ts';
import { linesSince, mergeBase, missingBase, patch, slashed } from './patch.ts';

/**
 * How each project writes the lcov report to `out` for the branch's changed `files` (no commands
 * when they change nothing its tests measure), and the folder the report's paths start from.
 */
type Project = { root: string; commands: (base: string, out: string, files: string[]) => [string, ...string[]][] };

/** A crate of the workspace: its name, its folder and the folders of the crates it depends on by path. */
export type Crate = { name: string; dir: string; uses: string[] };

/** What `crates` reads of `cargo metadata --no-deps --format-version 1`. */
type Metadata = {
	workspace_root: string;
	packages: { name: string; manifest_path: string; dependencies: { path?: string }[] }[];
};

/** The workspace's crates, from the root's cargo metadata, which reads only the manifests. */
const crates = (): Crate[] => {
	// SAFETY: cargo metadata's format version 1, whose dependencies have a `path` when they're the workspace's.
	const { workspace_root, packages } = JSON.parse(
		execFileSync('cargo', ['metadata', '--no-deps', '--format-version', '1', '--locked'], {
			encoding: 'utf8',
			maxBuffer: 1 << 28
		})
	) as Metadata;

	const folder = (path: string) => slashed(relative(workspace_root, path));

	return packages.map(({ name, manifest_path, dependencies }) => ({
		name,
		dir: folder(dirname(manifest_path)),
		uses: dependencies.flatMap(({ path }) => (path === undefined ? [] : [folder(path)]))
	}));
};

/**
 * The cargo flags for the crates `files` (the ones the locallibrary filter selects) change and every
 * crate that depends on them, directly or not: `--workspace` when a file is in no crate.
 */
export function cargoScope(files: string[], workspace: Crate[]): string[] {
	const owners = files.map((file) => workspace.find(({ dir }) => file.startsWith(`${dir}/`)));
	const touched = owners.filter((crate) => crate !== undefined);

	if (touched.length < owners.length) return ['--workspace'];

	const scope = new Set(touched);

	// A Set's loop takes in what's added to it as it goes, so this reaches every dependent.
	for (const crate of scope) for (const user of workspace) if (user.uses.includes(crate.dir)) scope.add(user);

	return [...scope]
		.map(({ name }) => name)
		.toSorted()
		.flatMap((name) => ['-p', name]);
}

const vitest = (root: string, script: string): Project => ({
	root,
	commands: (base, out) => [
		[
			'pnpm',
			'--dir',
			root,
			'run',
			script,
			'--changed',
			base,
			'--coverage.thresholds=false',
			'--coverage.reporter=lcov',
			`--coverage.reportsDirectory=${out}`
		]
	]
});

// As ci.yml's jobs measure them: the root's tools (repo-checks.yml), each app and package's
// test:coverage, and the Rust workspace's `cargo coverage` without its thresholds (locallibrary-ci.yml).
export const PROJECTS = {
	tools: vitest('.', 'test:tools'),
	web: vitest('apps/web', 'test:coverage'),
	localtoolbox: vitest('apps/localtoolbox', 'test:coverage'),
	atstore: vitest('packages/atstore', 'test:coverage'),
	rust: {
		root: '.',
		commands: (_base, out, files) => {
			const selects = selecting(filterPaths('locallibrary'));
			const picked = files.filter((file) => selects(file));

			if (picked.length === 0) return [];

			const scope = cargoScope(picked, crates());

			return [
				['cargo', 'llvm-cov', 'nextest', ...scope, '--locked', '--no-report'],
				['cargo', 'coverage-report', ...scope, '--lcov', '--output-path', join(out, 'lcov.info')]
			];
		}
	}
} satisfies Record<string, Project>;

const USAGE = `usage: cli.ts changed <${Object.keys(PROJECTS).join('|')}> [--base <ref>]`;

/** Runs `project`'s tests for what the branch changes, then patch.ts's check over their report. */
export function changed(args: string[], projects: Partial<Record<string, Project>> = PROJECTS): Outcome {
	let parsed;

	try {
		parsed = parseArgs({ args, options: { base: { type: 'string', default: 'origin/main' } }, allowPositionals: true });
	} catch (error) {
		// SAFETY: parseArgs throws a TypeError for what it can't parse.
		return { lines: [(error as TypeError).message, USAGE], ok: false };
	}

	const {
		positionals: [name = '', ...extra],
		values: { base }
	} = parsed;

	const project = projects[name];

	if (project === undefined || extra.length > 0) return { lines: [USAGE], ok: false };

	// Vitest's --changed diffs the working tree against its ref, so given a main that has moved on it would also run
	// the tests for all that main changed since. The branch's own changes are the ones since it left main. Found
	// before any test runs, since patch's check would have no diff to hold to without it.
	const since = mergeBase(base);

	if (since === undefined) return { lines: [missingBase(base)], ok: false };

	const out = mkdtempSync(join(tmpdir(), 'changed-coverage-'));

	try {
		const commands = project.commands(since, out, [...linesSince(since).keys()]);

		if (commands.length === 0) return { lines: [`changed: nothing ${name}'s tests measure changed`], ok: true };

		for (const [command, ...rest] of commands) {
			console.log(`\n> ${[command, ...rest].join(' ')}`);

			const { status } = spawnSync(command, rest, { stdio: 'inherit' });

			if (status !== 0) return { lines: [`changed: ${command} ${rest.join(' ')} failed`], ok: false };
		}

		// Vitest writes the report, empty, even when no test reaches a changed file.
		return patch([join(out, 'lcov.info'), '--root', project.root, '--base', base]);
	} finally {
		rmSync(out, { recursive: true, force: true });
	}
}
