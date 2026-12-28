// Where a pull request's or merge queue group's base measurements come from: the artifact of the CI
// run of that commit (a merge queue group's or a push's), or of the nearest commit before it on main's first-parent line that ci.yml's
// paths filter for the job says is the same, since each group's head becomes main. Loaded only for
// this command, as it needs the root's dependencies, which the jobs that only check don't install.
// With <measured-by>, the commit whose scripts measure the head, a base whose scripts count another
// way has no numbers to compare with, so the job measures it with that commit's (LOC-1530).
//
//   node tools/budgets/cli.ts baseline <sha> <filter> <artifact> <dir> [<measured-by>]
//       downloads <artifact> into <dir>; prints `found=true` and `from=<commit>`, or `found=false`
//       (and `counted=differently` when <measured-by>'s scripts aren't <sha>'s), and warns on stderr
//       for each run it skips; when it can't look, it fails with an `::error` annotation on stderr
//       that says why
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { filterPaths, selected } from '../ci-filters.ts';
import type { Outcome } from '../outcome.ts';

// gh's stderr is kept rather than shown, so a failed call's error says why it failed.
const gh = (...args: string[]) => execFileSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

// gh's ways of saying a run has no such artifact to download: none by that name, none left unexpired,
// or no such run any more (one gone since the listing).
export const NO_ARTIFACT = [
	'no artifact matches any of the names or patterns provided',
	'no valid artifacts found to download',
	'HTTP 404'
];

/**
 * Prints a workflow command on stderr, since stdout is the step's outputs. `title` is a literal without
 * `:`, `,` or `%`, which a property would need escaped too.
 */
function annotate(level: 'warning' | 'error', title: string, message: string): void {
	// A workflow command's data ends at a newline and reads `%` as an escape, so `%`, `\r` and `\n` are escaped.
	const data = message.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A');

	console.error(`::${level} title=${title}::${data}`);
}

/**
 * Runs gh and gives its stdout, or nothing when it fails with stderr that says one of `skippable`, which
 * it warns of as `skipping` and why. Any other failure (a rate limit, an outage) throws, since skipping
 * every run would read as no base.
 */
function ghOrSkip(skippable: string[], skipping: string, ...args: string[]): string | undefined {
	try {
		return gh(...args);
	} catch (error) {
		// SAFETY: `gh` throws execFileSync's Error, which carries gh's stderr once gh ran (none when it never started).
		const why = ((error as Error & { stderr?: string }).stderr ?? '').trim();

		if (!skippable.some((message) => why.includes(message))) throw error;

		annotate('warning', 'Baseline run skipped', `${skipping}: ${why}`);

		return undefined;
	}
}

// The events whose runs measure the commit they're of. A pull request's run measures its merge
// commit, which holds its base branch as it was then, so its artifact isn't its head's numbers.
const MEASURES_ITS_COMMIT = new Set(['push', 'merge_group']);

/** The runs that kept an unexpired `artifact`, newest first, by the commit each was of: one listing, not a request per commit. */
function runsByCommit(artifact: string): Map<string, number[]> {
	const listed = gh(
		'api',
		'--paginate',
		'--slurp',
		`repos/{owner}/{repo}/actions/artifacts?name=${artifact}&per_page=100`
	);

	// SAFETY: `--slurp` gives the listing's pages as an array, each with GitHub's `artifacts` array.
	const pages = JSON.parse(listed) as {
		artifacts: { expired: boolean; workflow_run: { id: number; head_sha: string } }[];
	}[];

	const runs = new Map<string, number[]>();

	for (const { expired, workflow_run: from } of pages.flatMap((page) => page.artifacts)) {
		if (!expired) runs.set(from.head_sha, [...(runs.get(from.head_sha) ?? []), from.id]);
	}

	return runs;
}

/** Downloads `artifact` from the first of `runs` that's a push or merge queue run into `dir`: whether one had it. */
function downloaded(runs: number[], artifact: string, dir: string): boolean {
	return runs.some((id) => {
		// The artifact listing can still name a run whose lookup 404s (LOC-2028): that run is skipped and
		// the next is tried. gh says `HTTP 404` on stderr.
		const event = ghOrSkip(
			['HTTP 404'],
			`GitHub can't find run ${id}`,
			'api',
			`repos/{owner}/{repo}/actions/runs/${id}`,
			'--jq',
			'.event'
		);

		if (event === undefined || !MEASURES_ITS_COMMIT.has(event.trim())) return false;

		// A run without the artifact, or one gone since the listing, is skipped too.
		const download = ghOrSkip(
			NO_ARTIFACT,
			`run ${id} has no ${artifact}`,
			'run',
			'download',
			String(id),
			'--name',
			artifact,
			'--dir',
			dir
		);

		return download !== undefined;
	});
}

/**
 * `sha` and its first parents, newest first, each as its hash then the files it changed. Streamed line
 * by line from git, since the whole history's file names outgrow any buffer; leaving the loop stops git.
 */
async function* firstParents(sha: string): AsyncGenerator<string[]> {
	const log = spawn('git', ['log', '--first-parent', '--format=%x00%H', '--name-only', sha], {
		stdio: ['ignore', 'pipe', 'inherit']
	});

	const exited = once(log, 'close');
	let commit: string[] = [];

	try {
		for await (const line of createInterface({ input: log.stdout })) {
			if (line.startsWith('\0')) {
				if (commit.length > 0) yield commit;

				commit = [line.slice(1)];
			} else if (line !== '') commit.push(line);
		}

		const [code] = await exited;

		if (code !== 0) throw new Error(`git log ${sha} exited with ${String(code)}`);

		yield commit;
	} finally {
		log.kill();
	}
}

// Back from `sha` along main's first parents, each commit with the files it changed, until one changed
// what the job measures: that one's numbers are still `sha`'s, the ones before it aren't. Looking costs
// nothing per commit, so it goes as far as the checkout's history does.
async function baseline(sha: string, filter: string, artifact: string, dir: string): Promise<Outcome> {
	const paths = filterPaths(filter);
	const runs = runsByCommit(artifact);

	for await (const [commit = '', ...changed] of firstParents(sha)) {
		if (downloaded(runs.get(commit) ?? [], artifact, dir)) return { lines: ['found=true', `from=${commit}`], ok: true };

		if (selected(paths, changed) !== undefined) break;
	}

	return { lines: ['found=false'], ok: true };
}

// The scripts that count what the budget jobs measure: a change to them moves every count (the
// getrandom library cachegrind.sh preloads cost --version 28,816 instructions, LOC-1530).
const COUNTING = ['tools/budgets/*.sh', '.github/actions/release-budgets'];

/** Whether `sha` and `by` have the same counting scripts. */
function countsAlike(sha: string, by: string): boolean {
	const { status } = spawnSync('git', ['diff', '--quiet', sha, by, '--', ...COUNTING]);

	if (status !== 0 && status !== 1) throw new Error(`git diff ${sha} ${by} exited with ${String(status)}`);

	return status === 0;
}

/** Runs `baseline <sha> <filter> <artifact> <dir> [<measured-by>]`. */
export async function run([command, ...args]: string[]): Promise<Outcome> {
	if (command !== 'baseline' || args.length < 4 || args.length > 5) {
		return { lines: ['usage: cli.ts baseline <sha> <filter> <artifact> <dir> [<measured-by>]'], ok: false };
	}

	// SAFETY: the length is checked just above.
	const [sha, filter, artifact, dir, by] = args as [string, string, string, string, string | undefined];

	try {
		if (by !== undefined && !countsAlike(sha, by)) return { lines: ['found=false', 'counted=differently'], ok: true };

		return await baseline(sha, filter, artifact, dir);
	} catch (error) {
		// The stack stays in the log, and the annotation puts why on the run's page too. The stack holds
		// gh's stderr as it came, so it's printed with workflow commands stopped: a line of it that
		// starts with `::` (indented or not, as the runner trims) or holds `##[` would otherwise run as one.
		const token = randomUUID();

		console.error(`::stop-commands::${token}`);
		console.error(error);
		console.error(`::${token}::`);

		// SAFETY: execFileSync and the git checks throw Errors, whose message says what failed and why.
		annotate('error', 'Baseline lookup failed', (error as Error).message.trim());

		return { lines: [], ok: false };
	}
}
