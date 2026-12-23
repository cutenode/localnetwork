import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { load, runSteps, type Step, standIns } from './run-steps.ts';

type Workflow = { jobs: Record<string, { steps: Step[] }> };

const steps = load<Workflow>('.github/workflows/scheduled-issue.yml').jobs.issue.steps;

// The mutants plan's step that finds the issue this keeps, to list its survivors again.
const finds = load<Workflow>('.github/workflows/locallibrary-scheduled.yml').jobs['mutants-plan'].steps.filter(
	({ id }) => id === 'issue'
);

const gh = standIns();

afterAll(gh.remove);

beforeEach(gh.reset);

const RUN = 'https://github.com/cutenode/localnetwork/actions/runs/42';

const DETAILS = "The report is the run's playwright-report artifact.";

const github = {
	'github.repository': 'cutenode/localnetwork',
	'github.server_url': 'https://github.com',
	'github.run_id': '42',
	'github.run_attempt': '1',
	'github.workflow': 'Web scheduled',
	'job.check_run_id': '9'
};

const FAILED = { number: 801, title: 'Weekly Web scheduled run failed' };

const WARNED = { number: 802, title: 'Weekly Web scheduled run warned' };

// Another workflow's, under the same label.
const OTHER = { number: 790, title: 'Weekly locallibrary-scheduled run failed' };

/** A job of the run as `gh run view --json jobs` lists it, which gives an unfinished one's conclusion as "". */
const job = (databaseId: number, name: string, status: string, conclusion: string) => ({
	databaseId,
	name,
	status,
	conclusion,
	url: `${RUN}/job/${databaseId}`
});

// This job, still running while its steps read the run.
const SELF = job(9, 'report / issue', 'in_progress', '');

const passed = (name: string) => job(3, name, 'completed', 'success');

const skipped = (name: string) => job(4, name, 'completed', 'skipped');

/** Runs the workflow's own steps for a run with these jobs besides this one, with these issues open. */
const run = (jobs: ReturnType<typeof job>[], findings: string, open: { number: number; title: string }[]) => {
	runSteps(
		steps,
		{ ...gh.env, ISSUES: JSON.stringify(open), RUN_VIEW: JSON.stringify({ jobs: [...jobs, SELF] }) },
		{
			...github,
			'inputs.label': 'web',
			'inputs.details': DETAILS,
			'inputs.findings': findings,
			'inputs.cadence': 'Weekly'
		}
	);

	return gh.calls();
};

const E2E = job(7, 'e2e (webkit)', 'completed', 'failure');

const LISTED = `- [e2e (webkit)](${RUN}/job/7)`;

describe('the scheduled failure issue', () => {
	it('opens for a failed job, naming it, with the labels', () => {
		expect(run([passed('lighthouse'), E2E], '', [OTHER])).toEqual([
			[
				'issue',
				'create',
				'--title',
				'Weekly Web scheduled run failed',
				'--label',
				'scheduled-failure',
				'--label',
				'web',
				'--body',
				`Failed in ${RUN}:\n\n${LISTED}\n\n${DETAILS}`
			]
		]);
	});

	// Only success and skipped pass. The list of failing conclusions this replaced missed
	// action_required and startup_failure, so a job that never started closed the issue (LOC-1724).
	it.each([
		'failure',
		'timed_out',
		'cancelled',
		'action_required',
		'startup_failure',
		'stale',
		'neutral',
		'abandoned',
		'Success'
	])('keeps the issue open for a job that ended %j', (conclusion) => {
		expect(run([passed('lighthouse'), job(7, 'e2e (webkit)', 'completed', conclusion)], '', [FAILED])).toEqual([
			['issue', 'comment', '801', '--body', expect.stringContaining(`- [e2e (webkit)](${RUN}/job/7)`)]
		]);
	});

	it('says how a job ended when it did not fail outright', () => {
		expect(run([job(7, 'e2e (webkit)', 'completed', 'startup_failure')], '', [FAILED])).toEqual([
			['issue', 'comment', '801', '--body', `Failed in ${RUN}:\n\n${LISTED} (startup_failure)\n\n${DETAILS}`]
		]);
	});

	it('gets a comment with the findings while a warned one is open', () => {
		expect(run([passed('fuzz')], '\n\nFuzz coverage dropped.', [OTHER, WARNED])).toEqual([
			['issue', 'comment', '802', '--body', `Passed in ${RUN}, with warnings.\n\nFuzz coverage dropped.\n\n${DETAILS}`]
		]);
	});

	it('closes the open one once a run passes with nothing found', () => {
		expect(run([passed('e2e'), skipped('fuzz')], '\n', [FAILED])).toEqual([
			['issue', 'close', '801', '--comment', `Passed again: ${RUN}`]
		]);
	});

	it('is left alone by a run that passes when none is open', () => {
		expect(run([passed('e2e')], '', [OTHER])).toEqual([]);
	});
});

describe('the mutants plan', () => {
	it('finds the open issue without changing it', () => {
		const { outputs } = runSteps(finds, { ...gh.env, ISSUES: JSON.stringify([OTHER, WARNED]) }, github);

		expect(outputs).toEqual({ number: '802' });
		expect(gh.calls()).toEqual([]);
	});
});
