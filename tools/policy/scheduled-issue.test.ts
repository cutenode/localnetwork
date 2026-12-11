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
	'github.workflow': 'Web scheduled'
};

const FAILED = { number: 801, title: 'Weekly Web scheduled run failed' };

const WARNED = { number: 802, title: 'Weekly Web scheduled run warned' };

// Another workflow's, under the same label.
const OTHER = { number: 790, title: 'Weekly locallibrary-scheduled run failed' };

/** Runs the workflow's own steps for a run whose failed jobs `gh run view` lists, with these issues open. */
const run = (failed: string, findings: string, open: { number: number; title: string }[]) => {
	runSteps(
		steps,
		{ ...gh.env, ISSUES: JSON.stringify(open), RUN_VIEW: failed },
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

const E2E = '- [e2e (webkit)](https://github.com/cutenode/localnetwork/actions/runs/42/job/7)';

describe('the scheduled failure issue', () => {
	it('opens for a failed job, naming it, with the labels', () => {
		expect(run(E2E, '', [OTHER])).toEqual([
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
				`Failed in ${RUN}:\n\n${E2E}\n\n${DETAILS}`
			]
		]);
	});

	it('gets a comment with the findings while a warned one is open', () => {
		expect(run('', '\n\nFuzz coverage dropped.', [OTHER, WARNED])).toEqual([
			['issue', 'comment', '802', '--body', `Passed in ${RUN}, with warnings.\n\nFuzz coverage dropped.\n\n${DETAILS}`]
		]);
	});

	it('closes the open one once a run passes with nothing found', () => {
		expect(run('', '\n', [FAILED])).toEqual([['issue', 'close', '801', '--comment', `Passed again: ${RUN}`]]);
	});

	it('is left alone by a run that passes when none is open', () => {
		expect(run('', '', [OTHER])).toEqual([]);
	});
});

describe('the mutants plan', () => {
	it('finds the open issue without changing it', () => {
		const { outputs } = runSteps(finds, { ...gh.env, ISSUES: JSON.stringify([OTHER, WARNED]) }, github);

		expect(outputs).toEqual({ number: '802' });
		expect(gh.calls()).toEqual([]);
	});
});
