import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { data, Evaluator, Lexer, Parser } from '@actions/expressions';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { type Context, type Step, load, runSteps, standIns } from './run-steps.ts';

type Gate = { if: string; steps: Step[] };

/** `needs`, by job id: each job's result, and the changes job's outputs. */
type Needs = Record<string, { result: string; outputs?: Record<string, string> }>;

/** A page of a run's jobs, as the Actions API lists them. */
type Jobs = { total_count: number; jobs: { name: string; conclusion: string; runner_name: string }[] };

const gate = (path: string) => load<{ jobs: { passed: Gate } }>(path).jobs.passed;

const RUN_ID = '50941334574';

const HEAD_SHA = '4272687a43c6780666a7d4a60a07904bc315eff4';

// gh records its arguments in CALLS. Asked for the workflow's runs on the commit, it answers with this
// run, and a newer one when NEWER is true; asked for this run's jobs, it answers with JOBS; asked to
// force-cancel, it fails, as a fork's token does, so the step goes on without waiting for a cancel
// that never comes.
const bin = standIns({
	gh: [
		'#!/usr/bin/env node',
		'const args = process.argv.slice(2);',
		"require('node:fs').appendFileSync(process.env.CALLS, JSON.stringify(args) + '\\n');",
		`const runs = [{ id: ${RUN_ID} }, ...(process.env.NEWER === "true" ? [{ id: ${RUN_ID} + 1 }] : [])];`,
		`if (/^repos\\/cutenode\\/localnetwork\\/actions\\/workflows\\/(ci|pr-issue)\\.yml\\/runs\\?head_sha=${HEAD_SHA}&event=pull_request$/.test(args[1])) process.stdout.write(JSON.stringify({ workflow_runs: runs }));`,
		`else if (args[1] === "repos/cutenode/localnetwork/actions/runs/${RUN_ID}/jobs?per_page=100" && process.env.JOBS) process.stdout.write(process.env.JOBS);`,
		'else process.exit(1);',
		''
	].join('\n')
});

afterAll(bin.remove);

const repo = resolve(import.meta.dirname, '../..');

beforeEach(bin.reset);

const FORCE_CANCEL = ['api', '-X', 'POST', `repos/cutenode/localnetwork/actions/runs/${RUN_ID}/force-cancel`];

/**
 * What `job`'s steps print when they fail, as the runner runs them with `needs` and the rest of
 * `context`, or undefined when they pass. They run from a folder with only what the job's checkout
 * holds: its sparse paths, each a file or a folder whole.
 */
function failure(job: Gate, needs: Needs, context: Context = {}, newer = false, jobs?: Jobs) {
	const start = process.cwd();
	const tree = mkdtempSync(join(tmpdir(), 'gate-checkout-'));

	for (const path of String(job.steps[0].with?.['sparse-checkout']).trim().split('\n')) {
		cpSync(join(repo, path), join(tree, path), { recursive: true });
	}

	process.chdir(tree);

	try {
		runSteps(
			job.steps,
			{ ...bin.env, NEWER: String(newer), JOBS: jobs && JSON.stringify(jobs) },
			{
				'toJSON(needs)': JSON.stringify(needs),
				'github.event_name': 'merge_group',
				'github.event.pull_request.head.sha': HEAD_SHA,
				'github.workflow_ref': 'cutenode/localnetwork/.github/workflows/ci.yml@refs/pull/1256/merge',
				'github.run_id': RUN_ID,
				'github.repository': 'cutenode/localnetwork',
				...context
			}
		);

		return undefined;
	} catch (error) {
		// execFileSync's error for a step that exits nonzero carries what the step printed.
		return error instanceof Error && 'stdout' in error ? String(error.stdout) : '';
	} finally {
		process.chdir(start);
		rmSync(tree, { recursive: true, force: true });
	}
}

describe("ci.yml's CI passed", () => {
	const job = gate('.github/workflows/ci.yml');

	// What the changes job said had work, and what each call ended as, for run 50941334574's group.
	const WORK = { locallibrary: 'true', repo_checks: 'true', codeql: 'true', web: 'false', draft: 'false' };

	const PASSED = {
		changes: { result: 'success', outputs: WORK },
		locallibrary: { result: 'success' },
		'repo-checks': { result: 'success' },
		codeql: { result: 'success' },
		web: { result: 'skipped' },
		'prune-caches': { result: 'skipped' }
	} satisfies Needs;

	const errors = (
		needs: Needs,
		work: Record<string, string> = WORK,
		context: Context = {},
		newer = false,
		jobs?: Jobs
	) =>
		failure(
			job,
			needs,
			{
				'toJSON(needs.changes.outputs)': JSON.stringify(work),
				'needs.changes.outputs.draft': work.draft,
				...context
			},
			newer,
			jobs
		);

	const ci = (...args: Parameters<typeof errors>) => errors(...args) === undefined;

	// Under `!cancelled()`, a job GitHub cancelled on its own turned `cancelled()` true for the rest
	// of the run, and the check came out skipped, which the ruleset counts as passing (LOC-1668).
	it('always runs, so it never ends skipped', () => {
		expect(job.if).toBe('always()');
	});

	it('passes when every job passed, or was skipped with nothing to do', () => {
		expect(ci(PASSED)).toBe(true);
	});

	// Run 50941334574: its macOS job got no runner and Windows failed, and the group merged. Runs
	// 51117773431 and 51180645727: a call whose macOS job GitHub cancelled ended `abandoned`, which
	// GitHub's docs don't list, and those groups merged too (LOC-1703). The runner's own results
	// include more than the docs, so a result nobody has seen yet fails as well.
	it.each(['failure', 'cancelled', 'abandoned', 'succeededWithIssues', '', 'Success'])(
		'fails when a call ended %j',
		(result) => {
			expect(ci({ ...PASSED, locallibrary: { result } })).toBe(false);
		}
	);

	it('names the result it failed on', () => {
		const output = errors({ ...PASSED, locallibrary: { result: 'abandoned' } });

		expect(output).toContain('::error title=Not passed::locallibrary ended abandoned.');
	});

	it('fails when a call with work to do was skipped', () => {
		expect(ci({ ...PASSED, locallibrary: { result: 'skipped' } })).toBe(false);
	});

	it('passes a call skipped with nothing to do', () => {
		expect(ci({ ...PASSED, locallibrary: { result: 'skipped' } }, { ...WORK, locallibrary: 'false' })).toBe(true);
	});

	// A job's id has `-` where its changes output has `_`.
	it('reads the changes output of a job with a dash in its id', () => {
		expect(ci({ ...PASSED, 'repo-checks': { result: 'skipped' } })).toBe(false);
		expect(ci({ ...PASSED, 'repo-checks': { result: 'skipped' } }, { ...WORK, repo_checks: 'false' })).toBe(true);
	});

	it('fails on a draft, whose jobs were all skipped', () => {
		expect(ci(PASSED, { ...WORK, draft: 'true' })).toBe(false);
	});

	it('asks nothing of the API when it passes, or for a merge queue group', () => {
		ci(PASSED);
		ci({ ...PASSED, locallibrary: { result: 'cancelled' } });

		expect(bin.calls()).toEqual([]);
	});

	// Run 51823115542 (#1412's group): GitHub never gave its macOS job a runner (job 160216285974,
	// "not acquired") while Windows passed, and locallibrary-ci.yml's macos-retry ran it again.
	describe('when the call ran a job GitHub never gave a runner again', () => {
		const RETRIED = { ...PASSED, locallibrary: { result: 'abandoned', outputs: { retried: 'true' } } };

		const ran = (name: string, conclusion: string) => ({ name, conclusion, runner_name: 'GitHub Actions 1000132148' });

		const MACOS = 'locallibrary / other-os (macos-latest, all)';
		const RETRY = 'locallibrary / other-os (macos-latest, all, retry)';

		const lost = (name: string) => ({ name, conclusion: 'cancelled', runner_name: '' });

		const LISTED = [
			ran('changes', 'success'),
			ran('locallibrary / other-os (windows-latest, 1)', 'success'),
			ran('locallibrary / other-os (windows-latest, lint)', 'success'),
			ran('locallibrary / semver', 'skipped'),
			lost(MACOS),
			ran('locallibrary / macos-lost', 'success'),
			ran(RETRY, 'success'),
			ran('repo-checks / policy', 'success')
		];

		const page = (jobs: Jobs['jobs'], total = jobs.length) => ({ total_count: total, jobs });

		const JOBS = page(LISTED);

		const swapped = (name: string, replacement: Jobs['jobs'][number]) =>
			page(LISTED.map((each) => (each.name === name ? replacement : each)));

		it('passes when the job passed when run again', () => {
			expect(errors(RETRIED, WORK, {}, false, JOBS)).not.toBeDefined();
		});

		it.each([
			['the retry failed', swapped(RETRY, ran(RETRY, 'failure'))],
			['the retry got no runner either', swapped(RETRY, lost(RETRY))],
			['the retry never ran', page(LISTED.filter((each) => each.name !== RETRY))],
			['another of its jobs failed', swapped('locallibrary / semver', ran('locallibrary / semver', 'failure'))],
			// A job canceled once it had a runner (its timeout, or a cancel) isn't GitHub's capacity.
			['the job it ran again had a runner', swapped(MACOS, ran(MACOS, 'cancelled'))],
			// A call named otherwise than its jobs' prefix has none to show for it.
			["none of the run's jobs are the call's", page(LISTED.filter((each) => !each.name.startsWith('locallibrary / ')))]
		])('fails when %s', (_, jobs) => {
			expect(ci(RETRIED, WORK, {}, false, jobs)).toBe(false);
		});

		it("fails when the API's page doesn't hold every job", () => {
			expect(ci(RETRIED, WORK, {}, false, page(LISTED, LISTED.length + 1))).toBe(false);
		});

		it('still fails on the other calls', () => {
			expect(ci({ ...RETRIED, 'repo-checks': { result: 'failure' } }, WORK, {}, false, JOBS)).toBe(false);
		});
	});

	describe("in a pull request's run", () => {
		const PULL_REQUEST = { 'github.event_name': 'pull_request' };
		const CANCELLED = { ...PASSED, locallibrary: { result: 'cancelled' } };

		// LOC-1527: a newer run on the same commit reports its own check, so this one ends cancelled.
		it('cancels itself when a newer run on the same commit cancelled its jobs', () => {
			expect(ci(CANCELLED, WORK, PULL_REQUEST, true)).toBe(false);
			expect(bin.calls()).toContainEqual(FORCE_CANCEL);
		});

		it('fails when nothing newer cancelled its jobs', () => {
			expect(ci(CANCELLED, WORK, PULL_REQUEST, false)).toBe(false);
			expect(bin.calls()).not.toContainEqual(FORCE_CANCEL);
		});

		// A newer run's cancel leaves this one's calls `cancelled` (run 51091923585), so `abandoned`
		// means GitHub dropped a job on its own, and the check stays red.
		it.each(['failure', 'abandoned'])('fails, and cancels nothing, when a call ended %s', (result) => {
			expect(ci({ ...PASSED, locallibrary: { result } }, WORK, PULL_REQUEST, true)).toBe(false);
			expect(bin.calls()).toEqual([]);
		});
	});
});

describe("pr-issue.yml's PR issue passed", () => {
	const job = gate('.github/workflows/pr-issue.yml');

	// The gate's `work` input, evaluated as GitHub would on `event` for a pull request by a `user`.
	const work = String(job.steps.find((step) => step.uses === './.github/actions/gate')?.with?.work);
	const expression = /^\$\{\{ (.+) \}\}$/.exec(work.trim())?.[1] ?? '';

	const evaluated = (event: string, user: string) => {
		const github = { event_name: event, event: { pull_request: { user: { type: user } } } };
		const ast = new Parser(new Lexer(expression).lex().tokens, ['github'], []).parse();
		// SAFETY: the reviver turns each JSON object into a dictionary, the top one included.
		const context = JSON.parse(JSON.stringify({ github }), data.reviver) as data.Dictionary;

		return new Evaluator(ast, context, new Map()).evaluate().coerceString();
	};

	const issue = (result: string, event: string, user: string) =>
		failure(job, { issue: { result } }, { [expression]: evaluated(event, user) }) === undefined;

	it('always runs, so it never ends skipped', () => {
		expect(job.if).toBe('always()');
	});

	// The issue job skips a merge queue group and a bot's pull request, which have no issue.
	it.each([
		['success', 'pull_request', 'User', true],
		['skipped', 'pull_request', 'Bot', true],
		['skipped', 'merge_group', 'User', true],
		['skipped', 'pull_request', 'User', false],
		['failure', 'pull_request', 'User', false],
		['cancelled', 'pull_request', 'User', false],
		['abandoned', 'pull_request', 'User', false]
	])('with the issue job %s on a %s by a %s, passes: %s', (result, event, user, passed) => {
		expect(issue(result, event, user)).toBe(passed);
	});

	// LOC-1527, as in ci.yml's: a newer run on the same commit reports its own check.
	it('cancels itself when a newer run on the same commit cancelled the issue job', () => {
		const context = {
			[expression]: evaluated('pull_request', 'User'),
			'github.event_name': 'pull_request',
			'github.workflow_ref': 'cutenode/localnetwork/.github/workflows/pr-issue.yml@refs/pull/1256/merge'
		};

		expect(failure(job, { issue: { result: 'cancelled' } }, context, true)).toBeDefined();
		expect(bin.calls()).toContainEqual(FORCE_CANCEL);
	});
});
