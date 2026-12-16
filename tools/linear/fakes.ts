// Stand-ins for Linear and GitHub, for tools/linear's tests, answering with the recorded fixtures:
// open pull requests on 2026-12-09 (fixtures/pulls.json, bodies cut to the lines naming issues),
// and Linear's answers to SETUP_QUERY and EVENT_QUERY the same day (comments cut to the issues
// they name).
import { readFileSync } from 'node:fs';
import type { Issues, PullDetail } from '../pr-meta/enrich.ts';
import type { Snapshot } from './event.ts';
import { type Fetch, GITHUB, type Json, LINEAR, client } from './graphql.ts';
import type { Workspace } from './setup.ts';
import type { Pull, Pulls } from './stacks.ts';

// Each fixture is the data its query returned, recorded as it came.
const text = (name: string) => readFileSync(new URL(`fixtures/${name}.json`, import.meta.url), 'utf8');

export const recordedPulls = (): Pulls => JSON.parse(text('pulls'));

export const recordedEvent = (): Snapshot => JSON.parse(text('event'));

export const recordedSetup = (): Workspace => JSON.parse(text('setup'));

/** An open pull request from this repository's `head` into `base`, with `extra` on top. */
export const fakePull = (number: number, base: string, head: string, extra: Partial<Pull> = {}): Pull => ({
	id: `PR_${number}`,
	number,
	title: `PR ${number}`,
	url: `https://github.com/cutenode/localnetwork/pull/${number}`,
	isDraft: false,
	body: null,
	baseRefName: base,
	headRefName: head,
	headRefOid: `${number}`.padStart(40, '0'),
	reviewDecision: null,
	headRepository: { nameWithOwner: 'cutenode/localnetwork' },
	author: { login: 'botandbang' },
	labels: { nodes: [] },
	files: { nodes: [] },
	...extra
});

/** A request a stand-in got: its query, variables and Authorization header. */
export interface Sent {
	url: string;
	query: string;
	variables: { [key: string]: Json };
	authorization: string;
}

/** The data a stand-in answers one query with. */
type Data = Pulls | Snapshot | Workspace | Issues | PullDetail | { [key: string]: Json };

/** What a stand-in answers a query with. GraphQL data is an object, so a list is one answer per request, in turn. */
export type Answer = Data | Data[];

/** Answers each request with the first of `answers` whose key is in its query, as GraphQL data. */
export const world = (answers: { [key: string]: Answer }) => {
	const sent: Sent[] = [];

	const fetch: Fetch = async (url, init) => {
		// SAFETY: client() always sends a JSON string with the query and its variables, and its headers as a record.
		const { query, variables } = JSON.parse(init.body as string) as Omit<Sent, 'url' | 'authorization'>;

		// SAFETY: as above.
		const { Authorization: authorization } = init.headers as Record<string, string>;

		sent.push({ url, query, variables, authorization });

		const key = Object.keys(answers).find((candidate) => query.includes(candidate));

		if (key === undefined) return Response.json({ errors: [{ message: 'no answer' }] }, { status: 400 });

		const answer = answers[key];

		const asked = sent.filter((each) => each.query.includes(key)).length;

		return Response.json({ data: Array.isArray(answer) ? answer[asked - 1] : answer });
	};

	return {
		sent,
		linear: client(fetch, LINEAR, 'lin_api_test'),
		github: client(fetch, GITHUB, 'bearer test'),
		mutations: () => sent.filter(({ query }) => query.startsWith('mutation'))
	};
};
