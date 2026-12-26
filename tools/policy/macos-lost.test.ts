import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { type Step, load, runSteps, standIns } from './run-steps.ts';

type Job = { if: string; needs: string; steps: Step[]; env?: unknown; strategy?: unknown; 'runs-on'?: string };

const { jobs } = load<{ jobs: Record<string, Job> }>('.github/workflows/locallibrary-ci.yml');

const RUN_ID = '51823115542';

const JOB_ID = 160216285974;

const BRANCH = 'gh-readonly-queue/main/pr-1412-ce00beaec3a05ebdf8fe7183694660a91ec5feb1';

// gh answers this run's jobs with JOBS and the macOS job's annotations with ANNOTATIONS. Asked for the
// group's branch, it fails with GitHub's 404 when GONE is true.
const bin = standIns({
	gh: [
		'#!/usr/bin/env node',
		'const args = process.argv.slice(2);',
		'const answers = {',
		`  "repos/cutenode/localnetwork/actions/runs/${RUN_ID}/jobs?per_page=100": process.env.JOBS,`,
		`  "repos/cutenode/localnetwork/check-runs/${JOB_ID}/annotations": process.env.ANNOTATIONS,`,
		`  "repos/cutenode/localnetwork/git/ref/heads/${BRANCH}": process.env.GONE === "true" ? undefined : "{}",`,
		'};',
		'if (answers[args[1]] === undefined) {',
		'  process.stderr.write("gh: Not Found (HTTP 404)\\n");',
		'  process.exit(1);',
		'}',
		'process.stdout.write(answers[args[1]]);',
		''
	].join('\n')
});

afterAll(bin.remove);

const repo = resolve(import.meta.dirname, '../..');

// Run 51823115542's macOS job, which GitHub canceled after 20 minutes without a runner.
const NOT_ACQUIRED = [
	'The job was not acquired by Runner of type hosted even after multiple attempts',
	'Due to capacity constraints, jobs targeting macOS arm64 runners may experience longer queue times.'
];

const macos = (conclusion: string, runner_name: string) => ({
	id: JOB_ID,
	name: 'locallibrary / other-os (macos-latest, all)',
	conclusion,
	runner_name
});

/** What macos-lost's step says, run from a folder with only what its checkout holds. */
function lost({ job = macos('cancelled', ''), annotations = NOT_ACQUIRED, gone = false } = {}) {
	const { steps } = jobs['macos-lost'];
	const start = process.cwd();
	const tree = mkdtempSync(join(tmpdir(), 'macos-lost-'));

	cpSync(
		join(repo, String(steps[0].with?.['sparse-checkout'])),
		join(tree, String(steps[0].with?.['sparse-checkout']))
	);
	process.chdir(tree);

	try {
		const env = {
			...bin.env,
			JOBS: JSON.stringify({
				total_count: 2,
				jobs: [{ id: 1, name: 'changes', conclusion: 'success', runner_name: 'GitHub Actions 1' }, job]
			}),
			ANNOTATIONS: JSON.stringify(annotations.map((message) => ({ message }))),
			GONE: String(gone)
		};

		const context = {
			'github.token': 'token',
			'github.repository': 'cutenode/localnetwork',
			'github.run_id': RUN_ID,
			'github.ref_name': BRANCH
		};

		return runSteps(steps, env, context).context['steps.lost.outputs.lost'];
	} finally {
		process.chdir(start);
		rmSync(tree, { recursive: true, force: true });
	}
}

describe("locallibrary-ci.yml's macos-lost", () => {
	it('runs the macOS job again when GitHub never gave it a runner', () => {
		expect(lost()).toBe('true');
	});

	it.each([
		['it failed on its runner', { job: macos('failure', 'GitHub Actions 1000132148') }],
		['it was canceled on its runner', { job: macos('cancelled', 'GitHub Actions 1000132148') }],
		// Run 51828030785 (#1407's first group): the queue rebuilt it, and the next group's run canceled its macOS job before a runner took it.
		['something else canceled it first', { annotations: ['The run was canceled by @github-actions[bot].'] }],
		['the queue already dropped the group', { gone: true }]
	])("doesn't when %s", (_, options) => {
		expect(lost(options)).toBe('false');
	});

	// The gate takes macos-retry's pass for the macOS job's, so it has to be the same job.
	it("runs again with the macOS job's runner, env and steps", () => {
		const { macos: first, 'macos-retry': retry } = jobs;

		expect(retry.needs).toBe('macos-lost');
		expect([retry['runs-on'], retry.strategy, retry.env, retry.steps]).toEqual([
			first['runs-on'],
			first.strategy,
			first.env,
			first.steps
		]);
	});
});
