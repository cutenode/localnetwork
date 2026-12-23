// patch.ts's check over one project's tests for what the branch changes, as CI's patch-coverage step
// runs it over the project's whole suite. The pre-push hook and `pnpm verify:changed` run it:
//
//   node tools/coverage/cli.ts changed <project> [--base <ref>]
//
// A TypeScript project runs the script CI measures its coverage with, under Vitest's --changed: only
// the tests that import a file the branch changed since it left --base (origin/main by default) run, and the report
// holds the changed files alone. The thresholds are off, since they hold the whole suite's total,
// which CI checks. `rust` runs the workspace's tests under cargo-llvm-cov, with its own build.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import type { Outcome } from '../outcome.ts';
import { patch } from './patch.ts';

/** How each project writes the lcov report to `out`, and the folder the report's paths start from. */
type Project = { root: string; commands: (base: string, out: string) => [string, ...string[]][] };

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
		commands: (_base, out) => [
			['cargo', 'llvm-cov', 'nextest', '--workspace', '--locked', '--no-report'],
			['cargo', 'coverage-report', '--lcov', '--output-path', join(out, 'lcov.info')]
		]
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
	// the tests for all that main changed since. The branch's own changes are the ones since it left main. Without a
	// merge base, the ref goes as given and the run and patch.ts say what's wrong with it.
	const merge = spawnSync('git', ['merge-base', base, 'HEAD'], { encoding: 'utf8' });
	const since = merge.status === 0 ? merge.stdout.trim() : base;
	const out = mkdtempSync(join(tmpdir(), 'changed-coverage-'));

	try {
		for (const [command, ...rest] of project.commands(since, out)) {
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
