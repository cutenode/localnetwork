import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { type Answer, fakePull, world } from '../linear/fakes.ts';
import { repoLabels } from '../linear/labels.ts';
import type { Pull } from '../linear/stacks.ts';
import { type Issues, OWNED, type PullDetail, enrich } from './enrich.ts';
import { FIELDS, type Row, rendered, rowsIn } from './pr-meta.ts';

const SHA = 'abcdef1234567890abcdef1234567890abcdef12';

const pulls = (...nodes: Pull[]) => ({
	repository: { pullRequests: { nodes, pageInfo: { hasNextPage: false, endCursor: null } } }
});

const suite = (runNumber: number, status: string, conclusion: string | null, workflow = 'CI') => ({
	status,
	conclusion,
	workflowRun: {
		url: `https://github.com/cutenode/localnetwork/actions/runs/${runNumber}`,
		runNumber,
		workflow: { name: workflow }
	}
});

interface Extra {
	suites?: PullDetail['repository']['pullRequest']['commits']['nodes'][number]['commit']['checkSuites']['nodes'];
	next?: string | null;
	changelog?: string | null;
}

/** PULL_QUERY's answer: a page of files, then the rest of the pull request. */
const detail = (
	body: string,
	paths: string[],
	{ suites = [suite(12, 'COMPLETED', 'SUCCESS')], next = null, changelog = null }: Extra = {}
): PullDetail => ({
	repository: {
		pullRequest: {
			body,
			files: { pageInfo: { hasNextPage: next !== null, endCursor: next }, nodes: paths.map((path) => ({ path })) },
			commits: { nodes: [{ commit: { checkSuites: { nodes: suites } } }] }
		},
		changelog: changelog === null ? null : { text: changelog }
	}
});

// LOC-1542 and LOC-345 as ISSUES_QUERY returned them on 2026-12-15, with a cycle added to LOC-345.
const issues: Issues = {
	issues: {
		nodes: [
			{
				identifier: 'LOC-1542',
				title: 'ci: PR metadata as one collapsed, auto-enriched table instead of loose body lines',
				url: 'https://linear.app/localnetwork/issue/LOC-1542/ci-pr-metadata-as-one-collapsed-auto-enriched-table-instead-of-loose',
				priorityLabel: 'No priority',
				state: { name: 'Triage' },
				project: null,
				cycle: null,
				parent: null
			},
			{
				identifier: 'LOC-345',
				title: 'web: shows, follows and Find DJs on performers',
				url: 'https://linear.app/localnetwork/issue/LOC-345/web-shows-follows-and-find-djs-on-performers',
				priorityLabel: 'No priority',
				state: { name: 'Done' },
				project: { name: 'Launch', url: 'https://linear.app/localnetwork/project/launch-de5c710c85e8' },
				cycle: { number: 12 },
				parent: {
					identifier: 'LOC-287',
					title: 'web: acts replace projects (plan 4)',
					url: 'https://linear.app/localnetwork/issue/LOC-287/web-acts-replace-projects-plan-4'
				}
			}
		]
	}
};

const diagrams = [
	{ file: 'apps/web/README.md', heading: 'sign-in', sources: ['apps/web/src/a.ts'] },
	{ file: 'apps/web/README.md', heading: 'the-store', sources: ['apps/web/src/store.ts'] }
];

const people: Row[] = [
	{ field: FIELDS.issue, value: 'Part of LOC-1542' },
	{ field: FIELDS.issue, value: 'Fixes LOC-345' },
	{ field: FIELDS.checked, value: '`apps/web/README.md#the-store`: a rename \\| no more' },
	{ field: 'Notes', value: 'a row nobody reads' }
];

const stale: Row[] = [
	{ field: 'ci', value: 'passed long ago' },
	{ field: OWNED.linear, value: '[LOC-1542](https://linear.app/localnetwork/issue/LOC-1542): old title' }
];

const body = (rows: Row[]) => `What and why.\n\n${rendered(rows)}\n\nAfter the table.\n`;

const shots = ['A', 'A', 'B', 'C', 'D', 'E', 'F'].map(
	(story, index) => `apps/web/src/lib/ui/__screenshots__/${story}.stories.svelte/${index}.png`
);

const pull = fakePull(1140, 'bnb/loc-1542-pr-meta-table', 'bnb/loc-1542-pr-meta-enrich', {
	headRefOid: SHA,
	body: body([...people, ...stale]),
	labels: { nodes: [{ name: 'web' }, { name: 'blocked' }, { name: 'lexicons' }] }
});

const open = pulls(
	fakePull(1137, 'main', 'bnb/loc-1542-pr-meta-table'),
	pull,
	fakePull(1141, 'bnb/loc-1542-pr-meta-enrich', 'bnb/loc-1542-pr-meta-checks'),
	// A fork's branch of the same name as ours, which nothing is stacked on.
	fakePull(1142, 'main', 'bnb/loc-1542-pr-meta-table', { headRepository: { nameWithOwner: 'someone/localnetwork' } })
);

const CHANGES = 'apps/locallibrary/changes/loc-1542-pr-meta-enrich.md';

const changelog = '### Fixed\n\n- One.\n- Two.\n\n### Added\n\n- Three.\n';

const link = (path: string) => `[\`${path}\`](https://github.com/cutenode/localnetwork/blob/main/${path})`;

const changeLink = `[\`loc-1542-pr-meta-enrich.md\`](https://github.com/cutenode/localnetwork/blob/${SHA}/${CHANGES})`;

const written: Row[] = [
	...people,
	{
		field: OWNED.linear,
		value: `[LOC-1542](${issues.issues.nodes[0].url}): ci: PR metadata as one collapsed, auto-enriched table instead of loose body lines · Triage · No priority`
	},
	{
		field: OWNED.linear,
		value: `[LOC-345](${issues.issues.nodes[1].url}): web: shows, follows and Find DJs on performers · Done · No priority · project [Launch](https://linear.app/localnetwork/project/launch-de5c710c85e8) · cycle 12 · parent [LOC-287](https://linear.app/localnetwork/issue/LOC-287/web-acts-replace-projects-plan-4)`
	},
	{
		field: OWNED.stack,
		value:
			'on [#1137](https://github.com/cutenode/localnetwork/pull/1137), under [#1141](https://github.com/cutenode/localnetwork/pull/1141)'
	},
	{ field: OWNED.areas, value: '`web`, `lexicons`' },
	{ field: OWNED.ci, value: '[running](https://github.com/cutenode/localnetwork/actions/runs/12) on `abcdef123`' },
	{ field: OWNED.diagrams, value: `${link('apps/web/README.md#sign-in')}: to check` },
	{ field: OWNED.diagrams, value: `${link('apps/web/README.md#the-store')}: checked` },
	{
		field: OWNED.screenshots,
		value: '7 in A.stories.svelte, B.stories.svelte, C.stories.svelte, D.stories.svelte, E.stories.svelte and 1 more'
	},
	{ field: OWNED.changelog, value: `${changeLink}: Fixed: One.` },
	{ field: OWNED.changelog, value: `${changeLink}: Fixed: Two.` },
	{ field: OWNED.changelog, value: `${changeLink}: Added: Three.` }
];

const run = async (answers: Record<string, Answer>, linear = true, sha = SHA) => {
	const fake = world({ updatePullRequest: { updatePullRequest: { clientMutationId: null } }, ...answers });
	const lines: string[] = [];

	await enrich(
		{ workflow_run: { head_sha: sha } },
		{
			github: fake.github,
			linear: linear ? fake.linear : undefined,
			labels: repoLabels(),
			diagrams,
			log: (line) => lines.push(line)
		}
	);

	// SAFETY: the update's body is the body enrich wrote, a string.
	const bodies = fake.mutations().map(({ variables }) => variables.body as string);

	return { fake, lines, bodies };
};

const fullAnswers = (current: string) => ({
	'pullRequests(states: OPEN': open,
	'pullRequest(number:': [
		detail(current, ['apps/web/src/a.ts', ...shots], { next: 'MTAw' }),
		detail(current, ['apps/web/src/store.ts', CHANGES], {
			suites: [
				suite(10, 'COMPLETED', 'FAILURE'),
				suite(12, 'IN_PROGRESS', null),
				suite(13, 'COMPLETED', 'SUCCESS', 'Linear'),
				{ status: 'QUEUED', conclusion: null, workflowRun: null }
			],
			changelog
		})
	],
	'issues(first': issues
});

describe('enrich', () => {
	it("writes the rows it owns from GitHub, Linear and the diagrams, after people's rows, and nothing else", async () => {
		const { fake, lines, bodies } = await run(fullAnswers(pull.body ?? ''));

		expect(bodies).toEqual([body(written)]);
		expect(fake.mutations()[0].variables.id).toBe('PR_1140');
		expect(lines).toEqual([`#1140: wrote ${written.length - people.length} rows into the table.`]);

		const details = fake.sent.filter(({ query }) => query.includes('pullRequest(number:'));

		expect(details.map(({ variables }) => [variables.cursor, variables.changelog])).toEqual([
			[null, `${SHA}:${CHANGES}`],
			['MTAw', `${SHA}:${CHANGES}`]
		]);
		expect(fake.sent.find(({ query }) => query.includes('issues(first'))?.variables.numbers).toEqual([1542, 345]);
	});

	it('leaves a body it would write the same as it is', async () => {
		const { lines, bodies } = await run(fullAnswers(body(written)));

		expect(bodies).toEqual([]);
		expect(lines).toEqual(['#1140: the table is current.']);
	});

	it('keeps the Linear rows as they were without a Linear key, and drops them when no issue is named', async () => {
		const { fake, bodies } = await run(fullAnswers(pull.body ?? ''), false);

		expect(rowsIn(bodies[0]).filter(({ field }) => field === OWNED.linear)).toEqual(stale.slice(1));
		expect(fake.sent.some(({ query }) => query.includes('issues(first'))).toBe(false);

		const lone = fakePull(9, 'main', 'feature', { headRefOid: SHA });

		const unnamed = await run({
			'pullRequests(states: OPEN': pulls(lone),
			'pullRequest(number:': detail(body(stale), [])
		});

		expect(rowsIn(unnamed.bodies[0]).map(({ field }) => field)).toEqual([OWNED.ci]);
		expect(unnamed.fake.sent.some(({ query }) => query.includes('issues(first'))).toBe(false);
	});

	it("adds the table to a fork's body that has none, with no stack and CI's finished run", async () => {
		const fork = fakePull(7, 'main', 'patch-1', {
			headRefOid: SHA,
			headRepository: { nameWithOwner: 'someone/localnetwork' }
		});

		const { bodies } = await run({
			'pullRequests(states: OPEN': pulls(fork, fakePull(8, 'patch-1', 'next')),
			'pullRequest(number:': detail('Just text.', [])
		});

		const ci = {
			field: OWNED.ci,
			value: '[success](https://github.com/cutenode/localnetwork/actions/runs/12) on `abcdef123`'
		};

		expect(bodies).toEqual([`Just text.\n\n${rendered([ci])}\n`]);
	});

	it('says when CI has no run on the head yet', async () => {
		const { bodies } = await run({
			'pullRequests(states: OPEN': pulls(fakePull(9, 'main', 'feature', { headRefOid: SHA })),
			'pullRequest(number:': detail('', [], { suites: [] })
		});

		expect(rowsIn(bodies[0])).toEqual([{ field: OWNED.ci, value: 'no run on `abcdef123` yet' }]);
	});

	it("writes nothing when no open pull request's head is the run's commit", async () => {
		const { fake, lines } = await run({ 'pullRequests(states: OPEN': open }, true, 'f'.repeat(40));

		expect(fake.sent).toHaveLength(1);
		expect(lines).toEqual([`No open pull request has ${'f'.repeat(40)} as its head, so there's nothing to write.`]);
	});

	it("never changes the text around the table, or people's rows", async () => {
		const marker = /<!--|--!?>|<\/?details|<summary/i;
		const text = fc.string({ maxLength: 40 }).filter((value) => !marker.test(value));

		const row = fc.record({
			field: fc
				.string({ minLength: 1, maxLength: 12 })
				.filter((field) => field.trim() === field && !marker.test(field)),
			value: fc.string({ maxLength: 20 }).filter((value) => value.trim() === value && !marker.test(value))
		});

		await fc.assert(
			fc.asyncProperty(text, text, fc.array(row, { maxLength: 4 }), async (before, after, rows) => {
				const mine = rows.filter(
					({ field }) => !Object.values(OWNED).some((owned) => owned.toLowerCase() === field.toLowerCase())
				);

				const current = `${before}\n\n${rendered(mine)}\n\n${after}`;
				const lone = fakePull(9, 'main', 'feature', { headRefOid: SHA });

				const { bodies } = await run({
					'pullRequests(states: OPEN': pulls(lone),
					'pullRequest(number:': detail(current, []),
					'issues(first': { issues: { nodes: [] } }
				});

				const [result] = bodies;

				expect(result.startsWith(`${before}\n\n`)).toBe(true);
				expect(result.endsWith(`\n\n${after}`)).toBe(true);
				expect(rowsIn(result).slice(0, -1)).toEqual(rowsIn(current));
			}),
			{ numRuns: 50 }
		);
	});
});
