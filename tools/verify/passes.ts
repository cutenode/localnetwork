// The verify steps' passes, so a rerun runs only what failed. A pass is a small JSON file named by
// its key (inputs.ts) in the clone's git common dir, so every worktree shares it and two worktrees
// with the same files for a step share its pass. A pass older than a day doesn't count: some code
// reads the date, and timeouts depend on the machine's load.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export interface Pass {
	command: string;
	/** The working tree it passed on. */
	tree: string;
	/** When it passed, as an ISO time. */
	at: string;
	seconds: number;
}

const DAY = 24 * 60 * 60 * 1000;

// Steps whose pass never stands for a later run.
const NEVER_CACHED = [
	// Hegel's properties explore new inputs on each run, and they're in every nextest run but one
	// picked by a test's name: an ast-grep rule names each `prop_*`.
	/^cargo nextest run (?!.*-E "test\((?!prop_)\w+\)")/,
	/\bhegel\b/,
	// Fuzzing explores new inputs on each run too.
	/\bcargo (\+\S+ )?fuzz|\bpnpm (-C \S+ )?fuzz\b/,
	// What it checks against isn't in the tree: the base, the pull request, the published lexicons,
	// the registry's advisories and releases. tools/clippy, which verify:rust's clippy
	// steps and the Windows clippy hook job run, compares with origin/main.
	/HEAD\^|origin\/|merge-base|\btools\/clippy\/|"clippy for Windows"|\bgh |lexicons:goat breaking|^pnpm (audit|dedupe) /,
	// It installs what later steps read into this worktree, which another worktree's pass can't stand for.
	/^npm ci /,
	// A verify script, whose own steps keep their passes.
	/^pnpm verify/
];

/** Whether a pass of `command` may stand for a later run on the same key. */
export const cacheable = (command: string): boolean => !NEVER_CACHED.some((pattern) => pattern.test(command));

// The git common dir of each folder a run is in, looked up once rather than for every step's pass.
const commonDirs = new Map<string, string>();

const commonDir = (cwd = process.cwd()) => {
	const found =
		commonDirs.get(cwd) ??
		execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { encoding: 'utf8' }).trim();

	commonDirs.set(cwd, found);

	return found;
};

// VERIFY_PASSES moves them, which the tests use to start from none.
const folder = () => process.env.VERIFY_PASSES ?? join(commonDir(), 'verify', 'passed');

/** The pass kept for `key`, unless it's a day old. */
export const earlier = (key: string): Pass | undefined => {
	const file = join(folder(), `${key}.json`);

	if (!existsSync(file)) return undefined;

	// SAFETY: keep wrote it, as a Pass.
	const pass = JSON.parse(readFileSync(file, 'utf8')) as Pass;

	return Date.now() - Date.parse(pass.at) < DAY ? pass : undefined;
};

/** Keeps `pass` for `key`. */
export const keep = (key: string, pass: Pass): void => {
	mkdirSync(folder(), { recursive: true });
	writeFileSync(join(folder(), `${key}.json`), `${JSON.stringify(pass)}\n`);
};
