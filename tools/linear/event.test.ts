import { describe, expect, it } from 'vitest';
import { BOT, MAINTAINER } from './config.ts';
import { withStacks } from './document.ts';
import {
	type Payload,
	type Snapshot,
	assigneeChanges,
	contributorChanges,
	frontOfQueue,
	onEvent,
	openPulls
} from './event.ts';
import { recordedEvent, recordedPulls, world } from './fakes.ts';
import { repoLabels } from './labels.ts';
import { stacksTable } from './stacks.ts';

const pulls = recordedPulls();

const open = pulls.repository.pullRequests.nodes;

const VIOLA = 'dadb3fab-ad54-4aeb-b374-94dbb2d23295';

/** Linear on 2026-12-09, for a pull request naming LOC-1386 (the bot's) and LOC-1374 (viola's own). */
const snapshot = (): Snapshot => recordedEvent();

const event = (action: string, extra: Partial<NonNullable<Payload['pull_request']>> = {}): Payload => ({
	action,
	pull_request: {
		number: 1000,
		body: 'Fixes LOC-1386\n\nPart of LOC-1374',
		merged: false,
		user: { login: BOT.login },
		head: { ref: 'bnb/loc-1386-linear-as-code' },
		...extra
	}
});

const issue = (identifier: string, assignee: string | null, state = 'backlog') => ({
	id: `id-${identifier}`,
	identifier,
	state: { type: state },
	assignee: assignee === null ? null : { id: assignee }
});

const changed = (changes: { why: string }[]) => changes.map(({ why }) => why);

describe('assigneeChanges', () => {
	it('leaves an issue the bot already has and one its outside contributor holds', () => {
		expect(snapshot().named.nodes.map(({ identifier, assignee }) => [identifier, assignee?.id])).toEqual([
			['LOC-1386', BOT.id],
			['LOC-1374', VIOLA]
		]);
		expect(assigneeChanges(event('opened'), snapshot(), open)).toEqual([]);
	});

	it('assigns the bot to an open issue nobody has', () => {
		const linear = snapshot();

		linear.named.nodes = [issue('LOC-1', null), issue('LOC-2', null, 'completed'), issue('LOC-3', MAINTAINER.id)];

		expect(assigneeChanges(event('synchronize'), linear, open)).toEqual([
			{
				why: 'LOC-1: named by #1000, assign accountsbotandbang',
				field: 'issueUpdate',
				id: 'id-LOC-1',
				input: { assigneeId: BOT.id },
				inputType: 'IssueUpdateInput'
			}
		]);
	});

	it('leaves everything to a pull request someone else opened', () => {
		const linear = snapshot();

		linear.named.nodes = [issue('LOC-1', null), issue('LOC-2', BOT.id)];

		expect(assigneeChanges(event('opened', { user: { login: 'v10101a' } }), linear, open)).toEqual([]);
		expect(assigneeChanges(event('closed', { user: { login: 'v10101a' } }), linear, open)).toEqual([]);
		expect(assigneeChanges({}, linear, open)).toEqual([]);
	});

	it('unassigns the bot when its pull request closes unmerged, unless another open one names the issue', () => {
		const linear = snapshot();

		// #884 to #899 are Part of LOC-287.
		linear.named.nodes = [issue('LOC-1', BOT.id), issue('LOC-287', BOT.id), issue('LOC-3', BOT.id, 'canceled')];

		expect(changed(assigneeChanges(event('closed'), linear, open))).toEqual([
			'LOC-1: #1000 closed unmerged, unassign accountsbotandbang'
		]);
		expect(assigneeChanges(event('closed', { merged: true }), linear, open)).toEqual([]);
	});

	it('unassigns the bot only, never an outside contributor', () => {
		expect(assigneeChanges(event('closed'), snapshot(), [])).toEqual([
			expect.objectContaining({ why: 'LOC-1386: #1000 closed unmerged, unassign accountsbotandbang' })
		]);
	});

	it('counts the closed pull request itself as no longer naming its issues', () => {
		const linear = snapshot();

		linear.named.nodes = [issue('LOC-287', BOT.id)];

		const others = open.filter(({ number }) => number === 884);

		expect(changed(assigneeChanges(event('closed', { number: 884 }), linear, others))).toEqual([
			'LOC-287: #884 closed unmerged, unassign accountsbotandbang'
		]);
	});
});

/** viola's open LOC-1369, blocked by `blocker`. */
const blockedBy = (
	blocker: Partial<Snapshot['blocked']['nodes'][number]['inverseRelations']['nodes'][number]['issue']>
) => {
	const linear = snapshot();

	const viola = linear.blocked.nodes.find(({ identifier }) => identifier === 'LOC-1369');

	if (viola === undefined) throw new Error('recorded without LOC-1369');

	viola.inverseRelations.nodes = [
		{
			type: 'blocks',
			issue: {
				...issue('LOC-1381', null),
				creator: { id: MAINTAINER.id },
				labels: { nodes: [{ name: 'locallibrary' }] },
				...blocker
			}
		}
	];
	viola.comments.nodes = [];

	return { linear, viola };
};

describe('contributorChanges', () => {
	it("does nothing on 2026-12-09: viola's LOC-1369 is blocked only by her own LOC-1260", () => {
		expect(contributorChanges(snapshot())).toEqual([]);
	});

	it('labels our open issue that blocks an outside contributor, and comments on theirs once', () => {
		const { linear, viola } = blockedBy({});

		linear.label.nodes = [{ id: 'label' }];

		expect(contributorChanges(linear)).toEqual([
			{
				why: 'LOC-1369 is blocked by LOC-1381: comment',
				field: 'commentCreate',
				input: { issueId: viola.id, body: frontOfQueue('LOC-1381') },
				inputType: 'CommentCreateInput'
			},
			{
				why: 'LOC-1381 blocks an outside contributor: add "blocking contributor"',
				field: 'issueUpdate',
				id: 'id-LOC-1381',
				input: { addedLabelIds: ['label'] },
				inputType: 'IssueUpdateInput'
			}
		]);

		viola.comments.nodes = [{ body: 'LOC-1381', user: { id: BOT.id } }];
		viola.inverseRelations.nodes[0].issue.labels.nodes.push({ name: 'blocking contributor' });

		expect(contributorChanges(linear)).toEqual([]);
	});

	it("still comments when only someone else's comment names our issue", () => {
		const { linear, viola } = blockedBy({});

		viola.comments.nodes = [
			{ body: 'Waiting on LOC-1381', user: { id: VIOLA } },
			{ body: 'LOC-1', user: null }
		];

		expect(changed(contributorChanges(linear))).toEqual(['LOC-1369 is blocked by LOC-1381: comment']);
	});

	it('counts an issue we only hold as ours, and an outside GitHub author as outside', () => {
		const { linear, viola } = blockedBy({ creator: null, assignee: { id: BOT.id } });

		viola.creator = null;
		viola.externalUserCreator = { id: 'github-user' };

		expect(changed(contributorChanges(linear))).toEqual(['LOC-1369 is blocked by LOC-1381: comment']);
	});

	it("leaves issues that aren't ours, closed blockers, other relations, and our own or integrations' issues", () => {
		for (const blocker of [{ creator: { id: VIOLA } }, { state: { type: 'completed' } }]) {
			expect(contributorChanges(blockedBy(blocker).linear)).toEqual([]);
		}

		const related = blockedBy({});

		related.viola.inverseRelations.nodes[0].type = 'related';

		expect(contributorChanges(related.linear)).toEqual([]);

		for (const creator of [{ id: MAINTAINER.id, app: false }, { id: 'linear', app: true }, null]) {
			const { linear, viola } = blockedBy({});

			viola.creator = creator;

			expect(contributorChanges(linear)).toEqual([]);
		}
	});

	it('takes the label off an issue that no longer blocks anyone', () => {
		const linear = snapshot();

		linear.label.nodes = [{ id: 'label' }];
		linear.labelled.nodes = [{ id: 'id-LOC-5', identifier: 'LOC-5' }];

		expect(contributorChanges(linear)).toEqual([
			expect.objectContaining({
				why: 'LOC-5 blocks no outside contributor now: remove "blocking contributor"',
				id: 'id-LOC-5',
				input: { removedLabelIds: ['label'] }
			})
		]);
	});
});

describe('openPulls', () => {
	it('reads every page', async () => {
		const page = (hasNextPage: boolean, endCursor: string | null, nodes = open.slice(0, 1)) => ({
			repository: { pullRequests: { nodes, pageInfo: { hasNextPage, endCursor } } }
		});

		const answers = [page(true, 'next'), page(false, null, open.slice(1, 2))];

		const { github, sent } = world({
			get pullRequests() {
				return answers.shift() ?? {};
			}
		});

		expect((await openPulls(github)).map(({ number }) => number)).toEqual([open[0].number, open[1].number]);
		expect(sent.map(({ variables, authorization }) => [variables, authorization])).toEqual([
			[{ owner: 'cutenode', name: 'localnetwork', cursor: null }, 'bearer test'],
			[{ owner: 'cutenode', name: 'localnetwork', cursor: 'next' }, 'bearer test']
		]);
	});
});

describe('onEvent', () => {
	const labels = repoLabels();

	const run = async (payload: Payload, linear: Snapshot) => {
		const lines: string[] = [];

		const fake = world({ pullRequests: pulls, 'query(': linear, mutation: {} });

		await onEvent(payload, {
			linear: fake.linear,
			github: fake.github,
			labels,
			log: (line) => lines.push(line)
		});

		return { lines, sent: fake.sent, mutations: fake.mutations() };
	};

	it('asks Linear once for the issues the pull request names, and writes the stacks table in one request', async () => {
		const { lines, sent, mutations } = await run(event('opened'), snapshot());

		expect(sent.map(({ url }) => url)).toEqual([
			'https://api.github.com/graphql',
			'https://api.linear.app/graphql',
			'https://api.linear.app/graphql'
		]);
		expect(sent[1].variables).toMatchObject({ numbers: [1386, 1374], label: 'blocking contributor' });
		expect(lines).toEqual([
			'::notice::LOC has no "blocking contributor" label yet: run node tools/linear/cli.ts apply',
			'"Working with bnb on Local Network": write the stacks table again'
		]);
		expect(mutations[0].variables.input0).toEqual({
			content: withStacks(recordedEvent().document?.content ?? '', stacksTable(open, labels))
		});
		expect(stacksTable(open, labels)).toContain('[#884]');
	});

	it('changes nothing when the table is current, on a push to main', async () => {
		const linear = snapshot();

		const content = linear.document?.content ?? '';

		linear.document = { content: withStacks(content, stacksTable(open, labels)) };
		linear.label.nodes = [{ id: 'label' }];

		const { lines, sent, mutations } = await run({}, linear);

		expect(sent[1].variables).toMatchObject({ numbers: [] });
		expect(lines).toEqual(['Nothing to change in Linear.']);
		expect(mutations).toEqual([]);
	});

	it('changes nothing when Linear stored the table its own way', async () => {
		const linear = snapshot();

		// As Linear stored #951's first table: unneeded escapes dropped, GitHub links in angle brackets.
		const stored = stacksTable(open, labels)
			.replaceAll(/\\([()])/g, '$1')
			.replaceAll(/\]\((https:\/\/github\.com[^)]*)\)/g, '](<$1>)');

		linear.document = { content: withStacks(linear.document?.content ?? '', stored) };
		linear.label.nodes = [{ id: 'label' }];

		expect(stored).toContain('| feat(web): an unclaimed DJ');
		expect(stored).toContain('[#884](<https://github.com/cutenode/localnetwork/pull/884>)');
		expect((await run({}, linear)).mutations).toEqual([]);
	});

	it('leaves the table alone when the document is gone', async () => {
		const linear = snapshot();

		linear.document = null;

		const { mutations } = await run(event('closed', { merged: true }), linear);

		expect(mutations).toEqual([]);
	});
});
