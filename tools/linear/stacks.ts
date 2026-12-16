// The "Stacks open now" table, from the repository's open pull requests: every stack (pull requests
// based on another open pull request's branch, with the one at its root), its layers in order, the
// issues they name, the areas their labels and changed files touch, and how many are approved.
import { LABELS, REPOSITORY, SHARED_LOOK } from './config.ts';
import { namedIssues } from '../pr-meta/pr-meta.ts';
import type { Label } from './labels.ts';

export const PULLS_QUERY = `query($owner: String!, $name: String!, $cursor: String) {
	repository(owner: $owner, name: $name) {
		pullRequests(states: OPEN, first: 100, after: $cursor, orderBy: { field: CREATED_AT, direction: ASC }) {
			pageInfo { hasNextPage endCursor }
			nodes {
				id number title url isDraft body baseRefName headRefName headRefOid reviewDecision
				headRepository { nameWithOwner }
				author { login }
				labels(first: 50) { nodes { name } }
				files(first: 100) { nodes { path } }
			}
		}
	}
}`;

/** An open pull request, as PULLS_QUERY returns it. */
export interface Pull {
	id: string;
	number: number;
	title: string;
	url: string;
	isDraft: boolean;
	body: string | null;
	baseRefName: string;
	headRefName: string;
	headRefOid: string;
	/** Null when a fork's repository was deleted. */
	headRepository: { nameWithOwner: string } | null;
	reviewDecision: string | null;
	author: { login: string } | null;
	labels: { nodes: { name: string }[] };
	files: { nodes: { path: string }[] };
}

export interface Pulls {
	repository: { pullRequests: { nodes: Pull[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } } };
}

/** One stack: its root first, then each layer above it, nearest first. */
export type Stack = Pull[];

export const stacksOf = (pulls: Pull[]): Stack[] => {
	const branch = (repository: string | undefined, name: string) => `${repository}:${name}`;

	// A base is always a branch of this repository, so only a pull request from one of its branches
	// can be below another: a fork's branch of the same name isn't. Nothing is stacked on a pull
	// request from the default branch, which every other one is based on.
	const byHead = new Map(
		pulls.flatMap((pull) =>
			pull.headRefName === REPOSITORY.defaultBranch
				? []
				: [[branch(pull.headRepository?.nameWithOwner, pull.headRefName), pull] as const]
		)
	);

	const below = (pull: Pull) => byHead.get(branch(REPOSITORY.name, pull.baseRefName));

	/** The pull request, then each one below it down to its root, stopping where they loop. */
	const chain = (pull: Pull): Pull[] => {
		const layers = [pull];

		for (let next = below(pull); next !== undefined && !layers.includes(next); next = below(next)) layers.push(next);

		return layers;
	};

	const depth = (pull: Pull) => chain(pull).length - 1;

	const stacks = new Map<number, Pull[]>();

	for (const pull of pulls) {
		const layers = chain(pull);

		const base = layers[layers.length - 1];

		stacks.set(base.number, [...(stacks.get(base.number) ?? []), pull]);
	}

	return [...stacks.values()].flatMap((stack) =>
		stack.length > 1 ? [stack.toSorted((a, b) => depth(a) - depth(b) || a.number - b.number)] : []
	);
};

const touchesSharedLook = (pull: Pull) =>
	pull.labels.nodes.some(({ name }) => name === LABELS.sharedLook) ||
	pull.files.nodes.some(({ path }) => SHARED_LOOK.in.test(path) && !SHARED_LOOK.out.test(path));

/** The area labels a stack's pull requests carry, with `shared look` for its changed files too. */
export const areasOf = (stack: Stack, labels: Label[]): string[] => {
	const areas = new Set(labels.flatMap(({ area, name }) => (area ? [name] : [])));

	const found = new Set(
		stack.flatMap((pull) => pull.labels.nodes.map(({ name }) => name)).filter((name) => areas.has(name))
	);

	if (stack.some(touchesSharedLook)) found.add(LABELS.sharedLook);

	return [...found].sort();
};

const link = (pull: Pull) => `[#${pull.number}](${pull.url})`;

// A title is anyone's text, so every character Markdown reads as markup is escaped, and it stays on
// one line. Only a root's title is shown, and a root is always a pull request from this repository,
// since a fork's can't have another stacked on it.
const cell = (text: string) => text.replaceAll(/[\\`*_[\]()!<>|#~]/g, '\\$&').replaceAll(/\s+/g, ' ');

const issueLink = (id: string) => `[${id}](https://linear.app/localnetwork/issue/${id})`;

const stateOf = (stack: Stack): string => {
	const approved = stack.filter((pull) => pull.reviewDecision === 'APPROVED').length;

	const drafts = stack.filter((pull) => pull.isDraft).length;

	return `${approved} of ${stack.length} approved${drafts > 0 ? `, ${drafts} draft` : ''}`;
};

/** The stacks section's body: what it is, then a row for each stack, or a line saying there are none. */
export const stacksTable = (pulls: Pull[], labels: Label[]): string => {
	const intro =
		'Written from open pull requests by `tools/linear` whenever one opens, changes, is reviewed or closes. A stack is pull requests based on each other, root first. For any one area, `gh pr list` is always current.';

	const stacks = stacksOf(pulls);

	if (stacks.length === 0) return `${intro}\n\nNo stacks are open.`;

	const rows = stacks.map((stack) => {
		const [root] = stack;

		const issues = [...new Set(stack.flatMap((pull) => namedIssues(pull.body, pull.headRefName)))];

		const more = issues.length > 3 ? ` and ${issues.length - 3} more` : '';

		return [
			cell(root.title),
			(issues.slice(0, 3).map(issueLink).join(', ') || 'none') + more,
			`${link(root)} to ${link(stack[stack.length - 1])} (${stack.length})`,
			areasOf(stack, labels).join(', ') || 'none',
			stateOf(stack)
		];
	});

	const header = ['Stack', 'Issues', 'Pull requests', 'Areas', 'State'];

	const table = [header, header.map(() => '--'), ...rows].map((row) => `| ${row.join(' | ')} |`);

	return `${intro}\n\n${table.join('\n')}`;
};
