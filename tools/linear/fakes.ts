// Stand-ins for Linear and GitHub, for tools/linear's tests, answering with the recorded fixtures:
// open pull requests on 2026-12-09 (fixtures/pulls.json, bodies cut to the lines naming issues),
// and Linear's answers to SETUP_QUERY and EVENT_QUERY the same day (comments cut to the issues
// they name).
import { readFileSync } from 'node:fs';
import type { Snapshot } from './event.ts';
import { type Fetch, GITHUB, type Json, LINEAR, client } from './graphql.ts';
import type { Workspace } from './setup.ts';
import type { Pulls } from './stacks.ts';

// Each fixture is the data its query returned, recorded as it came.
const text = (name: string) => readFileSync(new URL(`fixtures/${name}.json`, import.meta.url), 'utf8');

export const recordedPulls = (): Pulls => JSON.parse(text('pulls'));

export const recordedEvent = (): Snapshot => JSON.parse(text('event'));

export const recordedSetup = (): Workspace => JSON.parse(text('setup'));

/** A request a stand-in got: its query, variables and Authorization header. */
export interface Sent {
	url: string;
	query: string;
	variables: { [key: string]: Json };
	authorization: string;
}

/** What a stand-in answers a query with. */
export type Answer = Pulls | Snapshot | Workspace | Json;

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

		return Response.json({ data: answers[key] });
	};

	return {
		sent,
		linear: client(fetch, LINEAR, 'lin_api_test'),
		github: client(fetch, GITHUB, 'bearer test'),
		mutations: () => sent.filter(({ query }) => query.startsWith('mutation'))
	};
};
