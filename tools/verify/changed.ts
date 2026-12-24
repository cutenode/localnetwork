// `pnpm verify:changed [--body <file>]`: the verify scripts for what the branch and the working tree
// change, picked as ci.yml's changes job picks CI's jobs: a script runs when one of its filters selects
// a changed file. With them come the checks CI runs of the pull request itself: the advisories and
// duplicates when the lockfile changes, the commit messages, and the diagrams, which read the pull
// request's body from <file> (without one, every diagram it would have to name fails).
import { spawnSync } from 'node:child_process';
import { selected } from '../ci-filters.ts';
import type { Outcome } from '../outcome.ts';
import { verify } from './run.ts';
import { DRIFT, SCRIPTS, type Scripts, paths } from './scripts.ts';

type Changed = { files: string[] } | { problem: string };

/** The scripts `files` call for, each with the first file that picked it. */
export const picks = (files: string[], scripts: Scripts = SCRIPTS) =>
	Object.entries(scripts).flatMap(([command, filters]) => {
		const file = filters.map((filter) => selected(paths(filter), files)).find((found) => found !== undefined);

		return file === undefined ? [] : [{ command, file }];
	});

const git = (cwd: string, ...args: string[]) => spawnSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 1 << 28 });

/** What the branch changes from origin/main, and the working tree on top of it (new files too), from `cwd`, the root. */
export const changedFiles = (cwd: string): Changed => {
	const branch = git(cwd, 'diff', '--name-only', '-z', 'origin/main...');

	if (branch.status !== 0)
		return {
			problem: "verify:changed compares with origin/main, which this checkout doesn't have: git fetch origin main"
		};

	const listed = [
		branch,
		git(cwd, 'diff', '--name-only', '-z', 'HEAD'),
		git(cwd, 'ls-files', '--others', '--exclude-standard', '-z')
	];

	return { files: [...new Set(listed.flatMap(({ stdout }) => stdout.split('\0').filter(Boolean)))] };
};

/**
 * Whether none of `filters` selects a changed file, for a hook job's `skip`: it passes, and the job skips, for a
 * push whose files only those filters leave out, such as docs no test reads.
 */
export const unchanged = (changed: Changed, filters: string[]): Outcome => {
	if ('problem' in changed) return { lines: [changed.problem], ok: false };

	const names = filters.join(' or ');
	const [picked] = picks(changed.files, { [names]: filters });

	return picked === undefined
		? { lines: [`Nothing ${names} selects changed from origin/main`], ok: true }
		: { lines: [`${names} selects ${picked.file}`], ok: false };
};

/** Runs the scripts the changed files call for, the drift check with `body` if given, and says which file picked each one. */
export const verifyChanged = (changed: Changed, body?: string, scripts: Scripts = SCRIPTS): Outcome => {
	if ('problem' in changed) return { lines: [changed.problem], ok: false };

	const picked = picks(changed.files, scripts);

	if (picked.length === 0) return { lines: ['Nothing changed from origin/main: nothing to verify'], ok: true };

	// Double quotes, which cmd.exe reads too.
	const withBody = (command: string) => (command === DRIFT && body !== undefined ? `${DRIFT} "${body}"` : command);

	const { lines, ok } = verify(
		'verify:changed',
		new Map([['verify:changed', picked.map(({ command }) => withBody(command))]])
	);

	return { lines: [...picked.map(({ command, file }) => `${command}: picked by ${file}`), ...lines], ok };
};
