// What a verify step's result depends on, as one key: the command, the files its ci.yml filters select
// (path, mode and blob, from a snapshot of the working tree), the tools it runs and the environment
// it reads. A change to a file the filters select changes the key, and a change elsewhere doesn't,
// which is how CI already decides to skip a job. A pass on one key stands for any tree with the same
// key (passes.ts).
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { selecting } from '../budgets/baseline.ts';
import { EVERY_CHANGE, SCRIPTS, paths } from './scripts.ts';

// Each step that has filters of its own, which a step's own command looks up.
const FILTERS = new Map<string, string[]>(Object.entries(SCRIPTS));

/** The variables a step's result can depend on beyond its files and tools. */
const ENV = ['CI', 'LOCALLIBRARY_MASTERDB', 'NEXTEST_PROFILE'];

const git = (args: string[], env = process.env) =>
	execFileSync('git', args, { encoding: 'utf8', env, maxBuffer: 1 << 28 }).trim();

/**
 * The working tree as a tree object, unstaged and untracked files included. It goes through a
 * scratch index of HEAD with no file times, so the real one is left alone and every file is hashed:
 * a copy of the real index would trust its file times, which miss an edit of the same size within
 * the time the index can tell apart (git's racy case), and a stale pass would follow.
 */
export function workingTree(): string {
	const scratch = mkdtempSync(join(tmpdir(), 'verify-tree-'));
	const env = { ...process.env, GIT_INDEX_FILE: join(scratch, 'index') };

	try {
		git(['read-tree', 'HEAD'], env);
		git(['add', '-A'], env);

		return git(['write-tree'], env);
	} finally {
		rmSync(scratch, { recursive: true, force: true });
	}
}

/** Each file of `tree`, as ls-tree prints it: `<mode> blob <object>\t<path>`. */
export const treeEntries = (tree: string): string[] =>
	git(['ls-tree', '-r', '-z', '--full-tree', tree]).split('\0').filter(Boolean);

/**
 * The key of `command`, a step of `script`, on a tree's `entries`, run with `outside` (the tools'
 * versions and what the preflight noted) and `env`. A step reads the files of its own filters when
 * it has them (verify:changed's steps are scripts), else its script's, else every file.
 */
export function inputKey(
	script: string,
	command: string,
	entries: string[],
	outside: string[],
	env: NodeJS.ProcessEnv
): string {
	const filters = FILTERS.get(command) ?? FILTERS.get(`pnpm ${script}`) ?? [EVERY_CHANGE];
	const picks = filters.map((filter) => selecting(paths(filter)));
	const hash = createHash('sha256');

	for (const line of [command, ...outside, ...ENV.map((name) => `${name}=${env[name] ?? ''}`)])
		hash.update(`${line}\n`);

	for (const entry of entries)
		if (picks.some((pick) => pick(entry.slice(entry.indexOf('\t') + 1)))) hash.update(`\0${entry}`);

	return hash.digest('hex');
}
