import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { load, runSteps, type Step, standIns } from './run-steps.ts';

const steps = load<{ jobs: { issue: { steps: Step[] } } }>('.github/workflows/deploy-status.yml').jobs.issue.steps;

// GitHub, as the steps use it through gh: `issue list` answers with ISSUES, and every other call is
// recorded.
const gh = standIns();

afterAll(gh.remove);

beforeEach(gh.reset);

const SERVER = 'https://github.com';

const SHA = '06b590515f92f2b50b6caea1e000eb6f32085cbb';

const TARGET = 'https://railway.com/project/31ee6b1f?environmentId=befeae48';

const MERGE = 'Merge pull request #807 from cutenode/dependabot/dependencies-678b280d76\n\nBump the group';

const OPEN = { number: 806, title: 'Production deploy skipped or failed' };

// Another issue labelled ci, such as a weekly run's.
const WEEKLY = { number: 790, title: 'Weekly locallibrary-scheduled run failed' };

/** Runs the workflow's own steps as the runner does, for Railway's status, with these issues open. */
const run = (STATE: string, DESCRIPTION: string, open: { number: number; title: string }[], MESSAGE = MERGE) => {
	runSteps(
		steps,
		{ ...gh.env, ISSUES: JSON.stringify(open) },
		{
			'github.repository': 'cutenode/localnetwork',
			'github.server_url': SERVER,
			'github.event.state': STATE,
			'github.event.description': DESCRIPTION,
			'github.event.sha': SHA,
			'github.event.commit.commit.message': MESSAGE,
			'github.event.target_url': TARGET
		}
	);

	return gh.calls();
};

const commit = `${SERVER}/cutenode/localnetwork/commit/${SHA}`;

const from = `${commit} (from ${SERVER}/cutenode/localnetwork/pull/807)`;

const body = (description: string, what = from) =>
	`Railway reported "${description}" for ${what}.\n\n${TARGET}\n\nThe live site keeps serving the last deploy that succeeded.`;

describe('the deploy status issue', () => {
	it('stays open when Railway had nothing to deploy', () => {
		expect(run('success', 'No deployment needed - watched paths not modified', [OPEN])).toEqual([]);
	});

	it('closes when a deploy goes out', () => {
		expect(run('success', 'Success - locallibrary.localnetwork.computer', [WEEKLY, OPEN])).toEqual([
			['issue', 'close', '806', '--comment', `Deployed again: ${from}`]
		]);
	});

	it('is left alone by a deploy when none is open', () => {
		expect(run('success', 'Success - locallibrary.localnetwork.computer', [WEEKLY])).toEqual([]);
	});

	it('opens for a failed deploy, with its pull request and what the site still runs', () => {
		expect(run('failure', 'Deployment failed', [WEEKLY])).toEqual([
			[
				'issue',
				'create',
				'--title',
				'Production deploy skipped or failed',
				'--label',
				'ci',
				'--label',
				'web',
				'--body',
				body('Deployment failed')
			]
		]);
	});

	it('gets a comment for each failure while one is open', () => {
		expect(run('failure', 'Skipped - CI check suite failed', [OPEN])).toEqual([
			['issue', 'comment', '806', '--body', body('Skipped - CI check suite failed')]
		]);
	});

	it('names no pull request for a commit that came from none', () => {
		expect(run('error', 'Deployment failed', [OPEN], 'Revert a change\n\nMerge pull request #1 later')).toEqual([
			['issue', 'comment', '806', '--body', body('Deployment failed', commit)]
		]);
	});
});
