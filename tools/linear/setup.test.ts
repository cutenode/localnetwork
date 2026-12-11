import { describe, expect, it } from 'vitest';
import { DOCUMENT } from './config.ts';
import { checkedIn } from './document.ts';
import { recordedSetup, world } from './fakes.ts';
import { repoLabels } from './labels.ts';
import { type Workspace, apply, check, drift } from './setup.ts';

/** The workspace on 2026-12-09, with the two labels as labels.yml has them. */
const recorded = (): Workspace => {
	const workspace = recordedSetup();

	workspace.team.labels.nodes = repoLabels()
		.filter(({ name }) => ['shared look', 'blocking contributor'].includes(name))
		.map(({ name, color, description }) => ({ id: name, name, color: `#${color.toUpperCase()}`, description }));

	return workspace;
};

const labels = repoLabels();

const whys = (workspace: Workspace) => drift(workspace, labels).map(({ why }) => why);

const ports = (workspace: Workspace) => {
	const lines: string[] = [];

	const fake = world({ 'query(': workspace, mutation: {} });

	return { ...fake, lines, ports: { linear: fake.linear, labels, log: (line: string) => lines.push(line) } };
};

describe('drift', () => {
	it('finds nothing to change in the workspace as it was on 2026-12-09, beyond the labels', () => {
		expect(whys(recorded())).toEqual([]);
	});

	it('reports the labels as they were on 2026-12-09: shared look worded differently, blocking contributor missing', () => {
		expect(whys(recordedSetup())).toEqual([
			'Label "shared look": its color or description differs from .github/labels.yml',
			'Label "blocking contributor": missing'
		]);
	});

	it('puts the Git automation back: a missing rule, a rule to the wrong state, and the mergeable rule', () => {
		const workspace = recorded();

		const rules = workspace.team.gitAutomationStates.nodes;

		const draft = rules.find(({ event }) => event === 'draft');

		if (draft) draft.state = { name: 'Todo' };

		workspace.team.gitAutomationStates.nodes = [
			...rules.filter(({ event }) => event !== 'start'),
			{ id: 'g-mergeable', event: 'mergeable', state: { name: 'In Progress' }, targetBranch: null },
			{ id: 'g-release', event: 'merge', state: { name: 'Todo' }, targetBranch: { id: 'release' } }
		];

		const changes = drift(workspace, labels);

		expect(changes.map(({ why }) => why)).toEqual([
			'Git automation: draft moves to Todo, not In Progress',
			'Git automation: add start → In Progress',
			'Git automation: remove the mergeable rule'
		]);
		expect(changes.map(({ field, id, input }) => ({ field, id, input }))).toEqual([
			{ field: 'gitAutomationStateUpdate', id: draft?.id, input: { stateId: 'abb3c552-753b-4c92-a9f6-632c26f2dcd3' } },
			{
				field: 'gitAutomationStateCreate',
				id: undefined,
				input: {
					teamId: '26c9ea6e-192d-4d76-95e1-e89e5ddb3a8f',
					event: 'start',
					stateId: 'abb3c552-753b-4c92-a9f6-632c26f2dcd3'
				}
			},
			{ field: 'gitAutomationStateDelete', id: 'g-mergeable', input: undefined }
		]);
	});

	it('says which rule moves to no state', () => {
		const workspace = recorded();

		workspace.team.gitAutomationStates.nodes[0].state = null;

		expect(whys(workspace)).toEqual(['Git automation: draft moves to nothing, not In Progress']);
	});

	it('fails when a state the rules name is gone', () => {
		const workspace = recorded();

		workspace.team.states.nodes = workspace.team.states.nodes.filter(({ name }) => name !== 'In Progress');
		workspace.team.gitAutomationStates.nodes = [];

		expect(() => whys(workspace)).toThrow('LOC has no "In Progress" state');
	});

	it('makes the view and the template again when they are gone, and corrects them when they differ', () => {
		const gone = recorded();

		gone.customViews.nodes = [];
		gone.templates = [];

		expect(drift(gone, labels).map(({ field }) => field)).toEqual(['customViewCreate', 'templateCreate']);

		const changed = recorded();

		changed.customViews.nodes[0].filterData = { state: { type: { eq: 'unstarted' } } };

		const [template] = changed.templates;

		template.templateData = JSON.stringify({
			descriptionData: { content: [{ type: 'heading', content: [{ text: 'Outcome' }, {}] }, { type: 'paragraph' }] }
		});

		expect(drift(changed, labels).map(({ why, input }) => [why, input])).toEqual([
			[
				'View "In flight": its description, filter or sharing differs',
				expect.objectContaining({ filterData: { state: { type: { eq: 'started' } } } })
			],
			[
				'Template "Task": its sections differ',
				{
					templateData: {
						descriptionData: {
							type: 'doc',
							content: expect.arrayContaining([expect.objectContaining({ type: 'heading' })])
						}
					}
				}
			]
		]);
	});

	it('reads a template with nothing in it as having no sections', () => {
		const workspace = recorded();

		for (const templateData of ['{"descriptionData":{"content":[{"type":"paragraph"}]}}', '{}']) {
			workspace.templates[0].templateData = templateData;

			expect(whys(workspace)).toEqual(['Template "Task": its sections differ']);
		}
	});

	it("rewrites the document's text and keeps its stacks table, pins it, and fails when it's gone", () => {
		const workspace = recorded();

		const document = workspace.document;

		if (document === null) throw new Error('recorded without the document');

		document.content = document.content.replace('## Questions', '## Questions?');
		workspace.team.pinnedResources = [{ document: null }];

		const [rewrite, pin] = drift(workspace, labels);

		expect(rewrite.why).toBe(
			'Document "Working with bnb on Local Network": its title or text differs from tools/linear/working-with-bnb.md'
		);

		// The text as it was, with the stacks table as it is.
		expect(rewrite.input).toEqual({ title: DOCUMENT.title, content: recordedSetup().document?.content });
		expect(pin.input).toEqual({
			teamId: '26c9ea6e-192d-4d76-95e1-e89e5ddb3a8f',
			documentId: DOCUMENT.id,
			showAsCard: true
		});

		workspace.document = null;

		expect(() => whys(workspace)).toThrow(`No document ${DOCUMENT.id}`);
	});

	it('fails for a label labels.yml lacks', () => {
		expect(() =>
			drift(
				recorded(),
				labels.filter(({ name }) => name !== 'blocking contributor')
			)
		).toThrow('.github/labels.yml has no "blocking contributor" label');
	});
});

describe('check', () => {
	it('prints each drift and fails', async () => {
		const { ports: p, lines } = ports(recordedSetup());

		await expect(check(p)).resolves.toBe(false);
		expect(lines).toEqual([
			'drift: Label "shared look": its color or description differs from .github/labels.yml',
			'drift: Label "blocking contributor": missing'
		]);
	});

	it('passes when nothing drifted', async () => {
		const { ports: p, lines } = ports(recorded());

		await expect(check(p)).resolves.toBe(true);
		expect(lines).toEqual(['Linear matches tools/linear.']);
	});
});

describe('apply', () => {
	it('sends every change in one request', async () => {
		const { ports: p, mutations, sent } = ports(recordedSetup());

		await expect(apply(p)).resolves.toBe(true);
		expect(sent).toHaveLength(2);
		expect(mutations()[0].query).toContain(
			'm0: issueLabelUpdate(id: $id0, input: $input0) { success } m1: issueLabelCreate(input: $input1)'
		);
		expect(mutations()[0].variables.input1).toEqual({
			color: '#e99695',
			description: "An outside contributor's issue is blocked by this one, so it goes first",
			name: 'blocking contributor',
			teamId: '26c9ea6e-192d-4d76-95e1-e89e5ddb3a8f'
		});
	});

	it('sends nothing when nothing drifted', async () => {
		const { ports: p, lines, mutations } = ports(recorded());

		await apply(p);

		expect(mutations()).toEqual([]);
		expect(lines).toEqual(['Linear already matches tools/linear.']);
	});

	it('keeps the checked-in text as it is', () => {
		expect(checkedIn()).toContain('## Stacks open now\n\n## Questions');
	});
});
