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

/**
 * Runs the workflow's own steps as the runner does, for Railway's status, with these issues open and
 * GitHub's API answering `api` by endpoint. With none, the lookup of what production runs fails.
 */
const run = (
	STATE: string,
	DESCRIPTION: string,
	open: { number: number; title: string }[],
	MESSAGE = MERGE,
	api: Record<string, ReturnType<typeof main> | { status: string }> = {}
) => {
	runSteps(
		steps,
		{ ...gh.env, ISSUES: JSON.stringify(open), API: JSON.stringify(api) },
		{
			'github.repository': 'cutenode/localnetwork',
			'github.server_url': SERVER,
			'github.event.context': 'localnetwork.computer - localnetwork',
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

// The 2026-12-13 order (LOC-1477), with SHA as the cancelled fdac4a2b3: its child ab944c0e7 went out,
// then fdac4a2b3's deploy was reported cancelled, while main had moved on to c160446ae, which needed
// no deploy.
const CHILD = 'ab944c0e7a7537a4b539bcb1bce0235a92748032';

const NEXT = 'c160446aeae982c44742f0992de054cb2935a35a';

/** An ISO time `minutes` ago, to the second, as GitHub gives a status's. */
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString().replace(/\.\d+Z$/, 'Z');

/**
 * main's newest commits, newest first, as the deploy step's query answers, each with its status and
 * when Railway reported it (a day ago unless given).
 */
const main = (...nodes: [string, string, string, string?][]) => ({
	data: {
		repository: {
			defaultBranchRef: {
				target: {
					history: {
						nodes: [
							...nodes.map(([oid, state, description, createdAt = ago(24 * 60)]) => ({
								oid,
								messageHeadline: MERGE.split('\n')[0],
								status: { context: { state, description, targetUrl: TARGET, createdAt } }
							})),
							// A commit from a merged branch, which Railway never deployed.
							{ oid: '9b3c8a7e1f0d2c4b6a8e0f1d3c5b7a9e2f4d6c8b', status: null }
						]
					}
				}
			}
		}
	}
});

const compare = (head: string) => `repos/cutenode/localnetwork/compare/${SHA}...${head}`;

const replaced = main(
	[NEXT, 'SUCCESS', 'No deployment needed - watched paths not modified'],
	[CHILD, 'SUCCESS', 'Success - locallibrary.localnetwork.computer'],
	[SHA, 'ERROR', 'Deployment cancelled']
);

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

	it('stays shut for a cancel whose commit a newer deploy already put live', () => {
		expect(
			run('error', 'Deployment cancelled', [WEEKLY], MERGE, {
				graphql: replaced,
				[compare(CHILD)]: { status: 'ahead' }
			})
		).toEqual([]);
	});

	it('opens for a cancel when the deploy that went out is older', () => {
		const PARENT = '53448a5b993ef9a79832f11fd9d60530606c2243';

		expect(
			run('error', 'Deployment cancelled', [WEEKLY], MERGE, {
				graphql: main(
					[SHA, 'ERROR', 'Deployment cancelled'],
					[PARENT, 'SUCCESS', 'Success - locallibrary.localnetwork.computer']
				),
				[compare(PARENT)]: { status: 'behind' }
			})
		).toEqual([expect.arrayContaining(['create', '--body', body('Deployment cancelled')])]);
	});

	it('opens when GitHub can say what production runs but not what it contains', () => {
		expect(run('error', 'Deployment cancelled', [WEEKLY], MERGE, { graphql: replaced })).toEqual([
			expect.arrayContaining(['create', '--body', body('Deployment cancelled')])
		]);
	});

	it('names no pull request for a commit that came from none', () => {
		expect(run('error', 'Deployment failed', [OPEN], 'Revert a change\n\nMerge pull request #1 later')).toEqual([
			['issue', 'comment', '806', '--body', body('Deployment failed', commit)]
		]);
	});
});

/** Runs the steps as the hourly run does, with main's deploys as `history` and these issues open. */
const hourly = (history: ReturnType<typeof main>, open: object[] = [WEEKLY]) => {
	runSteps(
		steps,
		{ ...gh.env, ISSUES: JSON.stringify(open), API: JSON.stringify({ graphql: history }) },
		{ 'github.repository': 'cutenode/localnetwork', 'github.server_url': SERVER, 'github.event_name': 'schedule' }
	);

	return gh.calls();
};

const DEPLOYING = 'Railway is deploying the service';

const LIVE: [string, string, string] = [CHILD, 'SUCCESS', 'Success - locallibrary.localnetwork.computer'];

// The workflow's comments, as gh names their author.
const ACTIONS = { login: 'github-actions' };

/** The open deploy issue as the workflow opened it, for another deploy. */
const OPENED = { ...OPEN, author: { login: 'app/github-actions' }, body: 'Skipped', comments: [] };

/** The body for SHA's deploy, pending since `at`. */
const stuck = (at: string) => body(DEPLOYING, `${from} at ${at}, and nothing after it`);

describe('the hourly check for a deploy left pending', () => {
	it('opens for a deploy still pending after half an hour', () => {
		const at = ago(45);

		expect(hourly(main([SHA, 'PENDING', DEPLOYING, at], LIVE))).toEqual([
			expect.arrayContaining(['create', '--body', stuck(at)])
		]);
	});

	it('waits on a deploy pending for less than half an hour', () => {
		expect(hourly(main([SHA, 'PENDING', DEPLOYING, ago(10)], LIVE))).toEqual([]);
	});

	it('comments once on the open issue, then waits for the deploy to end', () => {
		const at = ago(45);
		const history = main([SHA, 'PENDING', DEPLOYING, at], LIVE);

		expect(hourly(history, [OPEN])).toEqual([['issue', 'comment', '806', '--body', stuck(at)]]);
		gh.reset();
		expect(hourly(history, [{ ...OPENED, comments: [{ author: ACTIONS, body: stuck(at) }] }])).toEqual([]);
	});

	it('waits when the open issue was opened for the commit', () => {
		const at = ago(45);

		expect(hourly(main([SHA, 'PENDING', DEPLOYING, at], LIVE), [{ ...OPENED, body: stuck(at) }])).toEqual([]);
	});

	it("still reports when only someone else's text names the commit", () => {
		const at = ago(45);

		expect(
			hourly(main([SHA, 'PENDING', DEPLOYING, at], LIVE), [
				{ ...WEEKLY, author: OPENED.author, body: stuck(at) },
				{ ...OPENED, comments: [{ author: { login: 'someone' }, body: stuck(at) }] }
			])
		).toEqual([['issue', 'comment', '806', '--body', stuck(at)]]);
	});

	// 2026-12-14: a8a2d05b2's deploy stayed pending, and 6e50926e2 after it was skipped, which the
	// skipped deploy's own issue reported.
	it('leaves a pending deploy that a newer commit reported past', () => {
		expect(
			hourly(main([NEXT, 'FAILURE', 'Skipped - CI check suite failed'], [SHA, 'PENDING', DEPLOYING, ago(45)], LIVE))
		).toEqual([]);
	});

	it('looks past a newer commit that had nothing to deploy', () => {
		const at = ago(45);

		expect(
			hourly(
				main(
					[NEXT, 'SUCCESS', 'No deployment needed - watched paths not modified'],
					[SHA, 'PENDING', DEPLOYING, at],
					LIVE
				)
			)
		).toEqual([expect.arrayContaining(['create', '--body', stuck(at)])]);
	});
});
