// What .github/workflows/pr-meta.yml does when a pull request's PR issue or CI run finishes: it finds
// the open pull requests whose head is the run's commit and writes the rows a workflow keeps in each
// one's table, from GitHub, Linear and the default branch's diagrams. Every other row, the ones
// people write (Issue, Diagrams checked, Budget raise) and any it doesn't know, stays as it was, and
// so does everything outside the table. A body that would come out the same isn't written.
import { REPOSITORY, TEAM } from '../linear/config.ts';
import { openPulls } from '../linear/event.ts';
import type { Client } from '../linear/graphql.ts';
import type { Label } from '../linear/labels.ts';
import type { Pull } from '../linear/stacks.ts';
import { type Diagram, touched } from '../readmes/readmes.ts';
import { type Row, linked, namedIssues, rowsIn, withRows } from './pr-meta.ts';

/** The rows this writes, by field. A body's rows with these fields are replaced on every run. */
export const OWNED = {
	linear: 'Linear',
	stack: 'Stack',
	areas: 'Areas',
	ci: 'CI',
	diagrams: 'Diagram sources changed',
	screenshots: 'Screenshots redrawn',
	changelog: 'Changelog'
} as const;

export const PULL_QUERY = `query($owner: String!, $name: String!, $number: Int!, $cursor: String, $changelog: String!) {
	repository(owner: $owner, name: $name) {
		pullRequest(number: $number) {
			body
			files(first: 100, after: $cursor) { pageInfo { hasNextPage endCursor } nodes { path } }
			commits(last: 1) {
				nodes { commit { checkSuites(first: 50) { nodes { status conclusion workflowRun { url runNumber workflow { name } } } } } }
			}
		}
		changelog: object(expression: $changelog) { ... on Blob { text } }
	}
}`;

export const ISSUES_QUERY = `query($team: ID!, $numbers: [Float!]) {
	issues(first: 50, filter: { team: { id: { eq: $team } }, number: { in: $numbers } }) {
		nodes { identifier title url priorityLabel state { name } project { name url } cycle { number } parent { identifier title url } }
	}
}`;

const UPDATE = `mutation($id: ID!, $body: String!) { updatePullRequest(input: { pullRequestId: $id, body: $body }) { clientMutationId } }`;

interface Suite {
	status: string;
	conclusion: string | null;
	/** Null for a check suite another app runs. */
	workflowRun: { url: string; runNumber: number; workflow: { name: string } } | null;
}

/** What PULL_QUERY returns. */
export interface PullDetail {
	repository: {
		pullRequest: {
			body: string;
			files: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: { path: string }[] };
			commits: { nodes: { commit: { checkSuites: { nodes: Suite[] } } }[] };
		};
		/** Null when the head has no changelog file for the branch. */
		changelog: { text: string } | null;
	};
}

interface Linked {
	identifier: string;
	title: string;
	url: string;
}

interface Issue extends Linked {
	priorityLabel: string;
	state: { name: string };
	project: { name: string; url: string } | null;
	cycle: { number: number } | null;
	parent: Linked | null;
}

/** What ISSUES_QUERY returns. */
export interface Issues {
	issues: { nodes: Issue[] };
}

/** The parts of a workflow_run event payload this reads. */
export interface Payload {
	workflow_run: { head_sha: string };
}

export interface Ports {
	github: Client;
	/** Undefined without a Linear key, when the Linear rows stay as they were. */
	linear?: Client;
	labels: Label[];
	diagrams: Diagram[];
	log: (line: string) => void;
}

const [owner, name] = REPOSITORY.name.split('/');

const owned = new Set<string>(Object.values(OWNED).map((field) => field.toLowerCase()));

const pullLink = ({ number, url }: Pull) => `[#${number}](${url})`;

const issueRow = ({ identifier, title, url, state, priorityLabel, project, cycle, parent }: Issue): Row => {
	const parts = [
		`[${identifier}](${url}): ${title}`,
		state.name,
		priorityLabel,
		project === null ? '' : `project [${project.name}](${project.url})`,
		cycle === null ? '' : `cycle ${cycle.number}`,
		parent === null ? '' : `parent [${parent.identifier}](${parent.url})`
	];

	return { field: OWNED.linear, value: parts.filter(Boolean).join(' · ') };
};

/** The pull request below `pull` in its stack and the ones above it, as stacks.ts finds them. */
function stackRows(pull: Pull, open: Pull[]): Row[] {
	const fromHere = (other: Pull) => other.headRepository?.nameWithOwner === REPOSITORY.name;
	const below = open.find((other) => fromHere(other) && other.headRefName === pull.baseRefName);
	const above = fromHere(pull) ? open.filter((other) => other.baseRefName === pull.headRefName) : [];

	const parts = [
		below === undefined ? '' : `on ${pullLink(below)}`,
		above.length === 0 ? '' : `under ${above.map(pullLink).join(', ')}`
	];

	return below === undefined && above.length === 0
		? []
		: [{ field: OWNED.stack, value: parts.filter(Boolean).join(', ') }];
}

/** CI's newest run on the head, with its result and a link. */
function ciRow(suites: Suite[], sha: string): Row {
	const runs = suites.flatMap(({ status, conclusion, workflowRun: run }) =>
		run?.workflow.name === 'CI' ? [{ status, conclusion, run }] : []
	);

	const newest = runs.toSorted((a, b) => b.run.runNumber - a.run.runNumber).at(0);
	const head = `\`${sha.slice(0, 9)}\``;

	if (newest === undefined) return { field: OWNED.ci, value: `no run on ${head} yet` };

	const result =
		newest.status === 'COMPLETED' && newest.conclusion !== null ? newest.conclusion.toLowerCase() : 'running';

	return { field: OWNED.ci, value: `[${result}](${newest.run.url}) on ${head}` };
}

/** The story folders whose saved screenshots changed, a few by name. */
function screenshotRows(changed: string[]): Row[] {
	const shots = changed.filter((path) => path.split('/').includes('__screenshots__'));
	const folders = [...new Set(shots.map((path) => path.split('/').at(-2)))];
	const more = folders.length > 5 ? ` and ${folders.length - 5} more` : '';

	if (shots.length === 0) return [];

	return [{ field: OWNED.screenshots, value: `${shots.length} in ${folders.slice(0, 5).join(', ')}${more}` }];
}

/** Each entry of the branch's locallibrary changelog file, under the heading it goes in. */
function changelogRows(text: string | undefined, path: string, sha: string): Row[] {
	let heading = '';
	const entries: string[] = [];

	for (const line of (text ?? '').split('\n')) {
		heading = /^###\s+(.+)$/.exec(line)?.[1] ?? heading;

		const entry = /^-\s+(.+)$/.exec(line)?.[1];

		if (entry !== undefined) entries.push(`${heading}: ${entry}`);
	}

	const link = `[\`${path.split('/').at(-1)}\`](https://github.com/${REPOSITORY.name}/blob/${sha}/${path})`;

	return entries.map((entry) => ({ field: OWNED.changelog, value: `${link}: ${entry}` }));
}

/** The pull request's body, files, CI runs and changelog, its files a page of 100 at a time. */
async function detail(github: Client, pull: Pull, changelog: string) {
	const files: string[] = [];
	let cursor: string | null = null;
	let page: PullDetail;

	do {
		page = await github<PullDetail>(PULL_QUERY, {
			owner,
			name,
			number: pull.number,
			cursor,
			changelog: `${pull.headRefOid}:${changelog}`
		});

		const { nodes, pageInfo } = page.repository.pullRequest.files;

		files.push(...nodes.map(({ path }) => path));
		cursor = pageInfo.hasNextPage ? pageInfo.endCursor : null;
	} while (cursor !== null);

	const { body, commits } = page.repository.pullRequest;
	const suites = commits.nodes.flatMap(({ commit }) => commit.checkSuites.nodes);

	return { body, files, suites, changelog: page.repository.changelog };
}

/** Writes the rows this owns in the table of each open pull request whose head is the run's commit. */
export const enrich = async (payload: Payload, ports: Ports): Promise<void> => {
	const sha = payload.workflow_run.head_sha;
	const open = await openPulls(ports.github);
	const pulls = open.filter(({ headRefOid }) => headRefOid === sha);

	if (pulls.length === 0) ports.log(`No open pull request has ${sha} as its head, so there's nothing to write.`);

	for (const pull of pulls) {
		const issues = namedIssues(pull.body, pull.headRefName);

		const linear =
			ports.linear === undefined || issues.length === 0
				? undefined
				: await ports.linear<Issues>(ISSUES_QUERY, { team: TEAM.id, numbers: issues.map((id) => Number(id.slice(4))) });

		const changelogPath = `apps/locallibrary/changes/${pull.headRefName.replace(/^bnb\//, '')}.md`;
		// Read last, so a person's edit in the meantime is what this writes over the least.
		const { body, files, suites, changelog } = await detail(ports.github, pull, changelogPath);
		const before = rowsIn(body);
		const people = before.filter((row) => !owned.has(row.field.toLowerCase()));
		const areas = new Set(ports.labels.flatMap(({ area, name: label }) => (area ? [label] : [])));
		const pullAreas = pull.labels.nodes.map(({ name: label }) => label).filter((label) => areas.has(label));

		const rows = [
			...people,
			...(ports.linear === undefined
				? before.filter((row) => row.field.toLowerCase() === OWNED.linear.toLowerCase())
				: (linear?.issues.nodes ?? []).map(issueRow)),
			...stackRows(pull, open),
			...(pullAreas.length === 0
				? []
				: [{ field: OWNED.areas, value: pullAreas.map((area) => `\`${area}\``).join(', ') }]),
			ciRow(suites, sha),
			...touched(ports.diagrams, files, body).map(({ name: diagram, state }) => ({
				field: OWNED.diagrams,
				value: `${linked(diagram)}: ${state}`
			})),
			...screenshotRows(files),
			...changelogRows(changelog?.text, changelogPath, sha)
		];

		const after = withRows(body, rows);

		if (after === body) {
			ports.log(`#${pull.number}: the table is current.`);
			continue;
		}

		await ports.github(UPDATE, { id: pull.id, body: after });
		ports.log(`#${pull.number}: wrote ${rows.length - people.length} rows into the table.`);
	}
};
