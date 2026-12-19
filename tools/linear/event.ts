// What .github/workflows/linear.yml does on each pull request event and each push to main. It reads
// the open pull requests from GitHub, makes one Linear query, and sends every change in one request:
//
// - The issues a bot pull request names are assigned to the bot, when nobody is assigned. An issue
//   with an assignee keeps it: an outside contributor's stays theirs, and one the maintainer holds
//   means they're on it.
// - When a bot pull request closes unmerged, the bot is unassigned from the issues it named that no
//   other open pull request names.
// - The pinned document's stacks table is written again from the open pull requests.
// - Our open issue that an outside contributor's open issue is blocked by gets the
//   `blocking contributor` label, and their issue a comment, once, saying ours goes first. The
//   label comes off once it blocks nobody's.
import { BOT, DOCUMENT, LABELS, OURS, REPOSITORY, TEAM } from './config.ts';
import { stacksOf as stacksSection, withStacks } from './document.ts';
import { type Change, type Client, batch } from './graphql.ts';
import { namedIssues } from '../pr-meta/pr-meta.ts';
import type { Label } from './labels.ts';
import { PULLS_QUERY, type Pull, type Pulls, stacksTable } from './stacks.ts';

export const EVENT_QUERY = `query($team: ID!, $document: String!, $label: String!, $numbers: [Float!], $ours: [ID!]) {
	document(id: $document) { content }
	label: issueLabels(filter: { team: { id: { eq: $team } }, name: { eq: $label } }) { nodes { id } }
	named: issues(first: 50, filter: { team: { id: { eq: $team } }, number: { in: $numbers } }) {
		nodes { id identifier state { type } assignee { id } }
	}
	blocked: issues(first: 50, filter: {
		team: { id: { eq: $team } }, state: { type: { nin: ["completed", "canceled"] } }, hasBlockedByRelations: { eq: true },
		or: [{ creator: { id: { nin: $ours } } }, { creator: { null: true } }]
	}) {
		nodes {
			id identifier creator { id app } externalUserCreator { id }
			inverseRelations(first: 20) {
				nodes { type issue { id identifier state { type } creator { id } assignee { id } labels { nodes { name } } } }
			}
			comments(first: 50) { nodes { body user { id } } }
		}
	}
	labelled: issues(first: 50, filter: { team: { id: { eq: $team } }, labels: { name: { eq: $label } } }) {
		nodes { id identifier }
	}
}`;

interface Ref {
	id: string;
}

interface Issue {
	id: string;
	identifier: string;
	state: { type: string };
	assignee: Ref | null;
}

interface Blocker extends Issue {
	creator: Ref | null;
	labels: { nodes: { name: string }[] };
}

interface Blocked {
	id: string;
	identifier: string;
	creator: (Ref & { app: boolean }) | null;
	externalUserCreator: Ref | null;
	inverseRelations: { nodes: { type: string; issue: Blocker }[] };
	comments: { nodes: { body: string; user: Ref | null }[] };
}

/** What EVENT_QUERY returns. */
export interface Snapshot {
	document: { content: string } | null;
	label: { nodes: Ref[] };
	named: { nodes: Issue[] };
	blocked: { nodes: Blocked[] };
	labelled: { nodes: { id: string; identifier: string }[] };
}

/** The parts of a GitHub event payload this reads. */
export interface Payload {
	action?: string;
	pull_request?: {
		number: number;
		body: string | null;
		merged: boolean;
		user: { login: string };
		head: { ref: string };
	};
}

export interface Ports {
	linear: Client;
	github: Client;
	labels: Label[];
	log: (line: string) => void;
}

const isOpen = (issue: { state: { type: string } }) => !['completed', 'canceled'].includes(issue.state.type);

/** Whether a bot pull request that names `issue` should assign it to the bot. */
export const takes = (issue: Issue): boolean => isOpen(issue) && issue.assignee === null;

/** Whether a bot pull request that closed unmerged should unassign the bot from `issue`. */
export const drops = (issue: Issue, stillNamed: Set<string>): boolean =>
	issue.assignee?.id === BOT.id && isOpen(issue) && !stillNamed.has(issue.identifier);

/** Whether someone outside the project filed `issue`: not us, and not an integration. */
export const external = (issue: Blocked): boolean =>
	issue.externalUserCreator !== null || (issue.creator !== null && !issue.creator.app && !OURS.has(issue.creator.id));

const ours = (issue: Blocker) => OURS.has(issue.creator?.id ?? '') || OURS.has(issue.assignee?.id ?? '');

const issueUrl = (identifier: string) => `https://linear.app/localnetwork/issue/${identifier}`;

/** The comment on an outside contributor's issue that ours blocks. Ours naming the blocker marks it as posted. */
export const frontOfQueue = (blocker: string) =>
	`This is blocked by [${blocker}](${issueUrl(blocker)}), so ${blocker} goes to the front of our queue. We'll comment here when it lands.`;

/** The changes for outside contributors' issues that ours block. */
export const contributorChanges = (snapshot: Snapshot): Change[] => {
	const changes: Change[] = [];

	const label = snapshot.label.nodes[0]?.id;

	const blocking = new Map<string, Blocker>();

	for (const issue of snapshot.blocked.nodes.filter(external)) {
		const blockers = issue.inverseRelations.nodes
			.filter((relation) => relation.type === 'blocks' && isOpen(relation.issue) && ours(relation.issue))
			.map((relation) => relation.issue);

		for (const blocker of blockers) {
			blocking.set(blocker.id, blocker);

			const posted = issue.comments.nodes.some(
				({ body, user }) => OURS.has(user?.id ?? '') && body.includes(blocker.identifier)
			);

			if (!posted)
				changes.push({
					why: `${issue.identifier} is blocked by ${blocker.identifier}: comment`,
					field: 'commentCreate',
					input: { issueId: issue.id, body: frontOfQueue(blocker.identifier) },
					inputType: 'CommentCreateInput'
				});
		}
	}

	if (label === undefined) return changes;

	for (const blocker of blocking.values())
		if (!blocker.labels.nodes.some(({ name }) => name === LABELS.blockingContributor))
			changes.push({
				why: `${blocker.identifier} blocks an outside contributor: add "${LABELS.blockingContributor}"`,
				field: 'issueUpdate',
				id: blocker.id,
				input: { addedLabelIds: [label] },
				inputType: 'IssueUpdateInput'
			});

	for (const issue of snapshot.labelled.nodes.filter(({ id }) => !blocking.has(id)))
		changes.push({
			why: `${issue.identifier} blocks no outside contributor now: remove "${LABELS.blockingContributor}"`,
			field: 'issueUpdate',
			id: issue.id,
			input: { removedLabelIds: [label] },
			inputType: 'IssueUpdateInput'
		});

	return changes;
};

/** The changes to the issues the event's pull request names. */
export const assigneeChanges = (payload: Payload, snapshot: Snapshot, open: Pull[]): Change[] => {
	const pull = payload.pull_request;

	if (pull === undefined || pull.user.login !== BOT.login) return [];

	const assign = (issue: Issue, assigneeId: string | null, why: string): Change => ({
		why: `${issue.identifier}: ${why}`,
		field: 'issueUpdate',
		id: issue.id,
		input: { assigneeId },
		inputType: 'IssueUpdateInput'
	});

	if (payload.action === 'closed') {
		if (pull.merged) return [];

		const others = open.filter(({ number }) => number !== pull.number);

		const stillNamed = new Set(others.flatMap(({ body, headRefName }) => namedIssues(body, headRefName)));

		return snapshot.named.nodes
			.filter((issue) => drops(issue, stillNamed))
			.map((issue) => assign(issue, null, `#${pull.number} closed unmerged, unassign ${BOT.name}`));
	}

	return snapshot.named.nodes
		.filter(takes)
		.map((issue) => assign(issue, BOT.id, `named by #${pull.number}, assign ${BOT.name}`));
};

/**
 * The stacks table as Linear stores it compares equal to the one written: Linear drops the escapes
 * Markdown doesn't need there, and puts a GitHub link's address in angle brackets.
 */
const comparable = (table: string): string =>
	table.replaceAll(/\\(?=[\\`*_[\]()!<>|#~])/g, '').replaceAll(/\]\(<([^>]*)>\)/g, ']($1)');

/** Every open pull request, a page of 100 at a time. */
export const openPulls = async (github: Client): Promise<Pull[]> => {
	const [owner, name] = REPOSITORY.name.split('/');

	const pulls: Pull[] = [];

	let cursor: string | null = null;

	do {
		const page: Pulls = await github(PULLS_QUERY, { owner, name, cursor });

		const { nodes, pageInfo } = page.repository.pullRequests;

		pulls.push(...nodes);
		cursor = pageInfo.hasNextPage ? pageInfo.endCursor : null;
	} while (cursor !== null);

	return pulls;
};

/** Applies the rules for one event. */
export const onEvent = async (payload: Payload, ports: Ports): Promise<void> => {
	const open = await openPulls(ports.github);

	const pull = payload.pull_request;

	const numbers = pull === undefined ? [] : namedIssues(pull.body, pull.head.ref).map((id) => Number(id.slice(4)));

	const snapshot = await ports.linear<Snapshot>(EVENT_QUERY, {
		team: TEAM.id,
		document: DOCUMENT.id,
		label: LABELS.blockingContributor,
		numbers,
		ours: [...OURS]
	});

	if (snapshot.label.nodes.length === 0)
		ports.log(`::notice::LOC has no "${LABELS.blockingContributor}" label yet: run node tools/linear/cli.ts apply`);

	const changes = [...assigneeChanges(payload, snapshot, open), ...contributorChanges(snapshot)];

	const content = snapshot.document?.content;

	const table = stacksTable(open, ports.labels);

	if (content !== undefined && comparable(stacksSection(content)) !== comparable(table))
		changes.push({
			why: `"${DOCUMENT.title}": write the stacks table again`,
			field: 'documentUpdate',
			id: DOCUMENT.id,
			input: { content: withStacks(content, table) },
			inputType: 'DocumentUpdateInput'
		});

	for (const { why } of changes) ports.log(why);

	if (changes.length === 0) ports.log('Nothing to change in Linear.');

	await batch(ports.linear, changes);
};
