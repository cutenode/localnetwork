// Compares the workspace with config.ts, and lists the changes that make it match: `check` prints
// them as drift, and `apply` sends them. Everything is read in one query.
import { DOCUMENT, GIT_AUTOMATION, LABELS, TEAM, TEMPLATES, type Template, VIEWS } from './config.ts';
import { checkedIn, stacksOf, staticText, withStacks } from './document.ts';
import { type Change, type Client, type Json, batch } from './graphql.ts';
import type { Label } from './labels.ts';

export const SETUP_QUERY = `query($team: String!, $document: String!, $labels: [String!]) {
	team(id: $team) {
		states { nodes { id name } }
		gitAutomationStates { nodes { id event state { name } targetBranch { id } } }
		pinnedResources { document { id } }
		labels(filter: { name: { in: $labels } }) { nodes { id name color description } }
	}
	customViews(first: 100) { nodes { id name description filterData shared team { id } } }
	templates { id name type team { id } templateData }
	document(id: $document) { title content }
}`;

/** What SETUP_QUERY returns. */
export interface Workspace {
	team: {
		states: { nodes: { id: string; name: string }[] };
		gitAutomationStates: {
			nodes: { id: string; event: string; state: { name: string } | null; targetBranch: { id: string } | null }[];
		};
		pinnedResources: { document: { id: string } | null }[];
		labels: { nodes: { id: string; name: string; color: string; description: string | null }[] };
	};
	customViews: {
		nodes: {
			id: string;
			name: string;
			description: string | null;
			filterData: Json;
			shared: boolean;
			team: { id: string } | null;
		}[];
	};
	templates: { id: string; name: string; type: string; team: { id: string } | null; templateData: string }[];
	document: { title: string; content: string } | null;
}

/** Ports to the world: Linear, the labels in labels.yml, and where lines go. */
export interface Ports {
	linear: Client;
	labels: Label[];
	log: (line: string) => void;
}

/** Linear's document for a template: a level 2 heading and a paragraph for each section. */
const templateData = ({ sections }: Template) => ({
	descriptionData: {
		type: 'doc',
		content: sections.flatMap(([heading, hint]): Json[] => [
			{ type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: heading }] },
			{ type: 'paragraph', content: [{ type: 'text', text: hint }] }
		])
	}
});

interface Node {
	type: string;
	content?: { text?: string }[];
}

/** A template's sections as Linear has them, whatever ids it gave its headings. */
const sectionsOf = (data: string): string[][] => {
	// SAFETY: Linear answers templateData as the JSON text of the template, its description a ProseMirror document.
	const { descriptionData } = JSON.parse(data) as { descriptionData?: { content?: Node[] } };

	const text = (node: Node) => (node.content ?? []).map((part) => part.text ?? '').join('');

	const sections: string[][] = [];

	for (const node of descriptionData?.content ?? []) {
		if (node.type === 'heading') sections.push([text(node), '']);
		else if (sections.length > 0) sections[sections.length - 1][1] += text(node);
	}

	return sections;
};

const same = (a: Json, b: Json) => JSON.stringify(a) === JSON.stringify(b);

/** The changes that make the workspace match config.ts, each with why. */
export const drift = (workspace: Workspace, labels: Label[]): Change[] => {
	const changes: Change[] = [];

	const { team } = workspace;

	const stateId = (name: string) => {
		const state = team.states.nodes.find((candidate) => candidate.name === name);

		if (state === undefined) throw new Error(`LOC has no "${name}" state`);

		return state.id;
	};

	// Rules for pull requests into any branch. A rule for one target branch isn't ours to manage.
	const rules = team.gitAutomationStates.nodes.filter((rule) => rule.targetBranch === null);

	for (const [event, name] of Object.entries(GIT_AUTOMATION)) {
		const rule = rules.find((candidate) => candidate.event === event);

		if (rule === undefined)
			changes.push({
				why: `Git automation: add ${event} → ${name}`,
				field: 'gitAutomationStateCreate',
				input: { teamId: TEAM.id, event, stateId: stateId(name) },
				inputType: 'GitAutomationStateCreateInput'
			});
		else if (rule.state?.name !== name)
			changes.push({
				why: `Git automation: ${event} moves to ${rule.state?.name ?? 'nothing'}, not ${name}`,
				field: 'gitAutomationStateUpdate',
				id: rule.id,
				input: { stateId: stateId(name) },
				inputType: 'GitAutomationStateUpdateInput'
			});
	}

	for (const rule of rules.filter((candidate) => !(candidate.event in GIT_AUTOMATION)))
		changes.push({
			why: `Git automation: remove the ${rule.event} rule`,
			field: 'gitAutomationStateDelete',
			id: rule.id
		});

	for (const view of VIEWS) {
		const live = workspace.customViews.nodes.find(
			(candidate) => candidate.team?.id === TEAM.id && candidate.name === view.name
		);

		const fields = { description: view.description, filterData: view.filterData, shared: view.shared };

		if (live === undefined)
			changes.push({
				why: `View "${view.name}": missing`,
				field: 'customViewCreate',
				input: { ...fields, name: view.name, teamId: TEAM.id },
				inputType: 'CustomViewCreateInput'
			});
		else if (!same(fields, { description: live.description, filterData: live.filterData, shared: live.shared }))
			changes.push({
				why: `View "${view.name}": its description, filter or sharing differs`,
				field: 'customViewUpdate',
				id: live.id,
				input: fields,
				inputType: 'CustomViewUpdateInput'
			});
	}

	for (const template of TEMPLATES) {
		const live = workspace.templates.find(
			(candidate) => candidate.team?.id === TEAM.id && candidate.type === 'issue' && candidate.name === template.name
		);

		if (live === undefined)
			changes.push({
				why: `Template "${template.name}": missing`,
				field: 'templateCreate',
				input: { type: 'issue', teamId: TEAM.id, name: template.name, templateData: templateData(template) },
				inputType: 'TemplateCreateInput'
			});
		else if (!same(sectionsOf(live.templateData), template.sections))
			changes.push({
				why: `Template "${template.name}": its sections differ`,
				field: 'templateUpdate',
				id: live.id,
				input: { templateData: templateData(template) },
				inputType: 'TemplateUpdateInput'
			});
	}

	const { document } = workspace;

	if (document === null) throw new Error(`No document ${DOCUMENT.id}: was it deleted? (${DOCUMENT.url})`);

	const text = checkedIn();

	if (document.title !== DOCUMENT.title || staticText(document.content) !== text)
		changes.push({
			why: `Document "${DOCUMENT.title}": its title or text differs from tools/linear/working-with-bnb.md`,
			field: 'documentUpdate',
			id: DOCUMENT.id,
			input: { title: DOCUMENT.title, content: withStacks(text, stacksOf(document.content)) },
			inputType: 'DocumentUpdateInput'
		});

	if (!team.pinnedResources.some((resource) => resource.document?.id === DOCUMENT.id))
		changes.push({
			why: `Document "${DOCUMENT.title}": not pinned on the team's page`,
			field: 'teamPinnedResourceCreate',
			input: { teamId: TEAM.id, documentId: DOCUMENT.id, showAsCard: true },
			inputType: 'TeamPinnedResourceCreateInput'
		});

	for (const name of Object.values(LABELS)) {
		const label = labels.find((candidate) => candidate.name === name);

		if (label === undefined) throw new Error(`.github/labels.yml has no "${name}" label`);

		const fields = { color: `#${label.color}`, description: label.description };

		const live = team.labels.nodes.find((candidate) => candidate.name === name);

		if (live === undefined)
			changes.push({
				why: `Label "${name}": missing`,
				field: 'issueLabelCreate',
				input: { ...fields, name, teamId: TEAM.id },
				inputType: 'IssueLabelCreateInput'
			});
		else if (!same(fields, { color: live.color.toLowerCase(), description: live.description }))
			changes.push({
				why: `Label "${name}": its color or description differs from .github/labels.yml`,
				field: 'issueLabelUpdate',
				id: live.id,
				input: fields,
				inputType: 'IssueLabelUpdateInput'
			});
	}

	return changes;
};

const read = (ports: Ports) =>
	ports.linear<Workspace>(SETUP_QUERY, { team: TEAM.id, document: DOCUMENT.id, labels: Object.values(LABELS) });

/** Prints where the workspace differs from config.ts. True when it doesn't. */
export const check = async (ports: Ports): Promise<boolean> => {
	const changes = drift(await read(ports), ports.labels);

	for (const { why } of changes) ports.log(`drift: ${why}`);

	if (changes.length === 0) ports.log('Linear matches tools/linear.');

	return changes.length === 0;
};

/** Makes the workspace match config.ts, in one request. */
export const apply = async (ports: Ports): Promise<boolean> => {
	const changes = drift(await read(ports), ports.labels);

	for (const { why } of changes) ports.log(`applying: ${why}`);

	await batch(ports.linear, changes);

	if (changes.length === 0) ports.log('Linear already matches tools/linear.');

	return true;
};
