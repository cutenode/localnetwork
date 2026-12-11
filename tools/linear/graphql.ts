// Linear's and GitHub's GraphQL APIs through `fetch`. Every change one run makes to Linear goes out
// as a single request (`batch`), after a single query, so a run costs Linear two requests at most.

/** The global fetch, or the tests' stand-in. */
export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

export const LINEAR = 'https://api.linear.app/graphql';

export const GITHUB = 'https://api.github.com/graphql';

/** A JSON value, as a query's variables and a mutation's input are. */
export type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

/** A query's variables, by name. */
export type Variables = { [name: string]: Json };

/** A GraphQL endpoint, called with `authorization` as the Authorization header. */
export const client =
	(fetch: Fetch, url: string, authorization: string) =>
	async <T>(query: string, variables: Variables = {}): Promise<T> => {
		const response = await fetch(url, {
			method: 'POST',
			headers: {
				Authorization: authorization,
				'Content-Type': 'application/json',
				'User-Agent': 'localnetwork tools/linear (https://github.com/cutenode/localnetwork)'
			},
			body: JSON.stringify({ query, variables })
		});

		// SAFETY: a GraphQL answer has data, errors or both; T is what the query asks for.
		const result = (await response.json()) as { data?: T; errors?: { message: string }[] };

		// The errors name the query's fields, never the Authorization header.
		if (!response.ok || result.errors !== undefined)
			throw new Error(`${url}: HTTP ${response.status} ${JSON.stringify(result.errors ?? result)}`);

		// SAFETY: a query without errors answers with its data.
		return result.data as T;
	};

export type Client = ReturnType<typeof client>;

/** One Linear mutation: its field, its arguments (`input` with its type), and what it's for. */
export interface Change {
	why: string;
	field: string;
	id?: string;
	input?: { [key: string]: Json };
	inputType?: string;
}

/** Sends every change as one request, each under its own alias. */
export const batch = async (linear: Client, changes: Change[]): Promise<void> => {
	if (changes.length === 0) return;

	const variables: Variables = {};

	const params: string[] = [];

	const fields = changes.map(({ field, id, input, inputType }, index) => {
		const args: string[] = [];

		if (id !== undefined) {
			variables[`id${index}`] = id;
			params.push(`$id${index}: String!`);
			args.push(`id: $id${index}`);
		}

		if (input !== undefined) {
			variables[`input${index}`] = input;
			params.push(`$input${index}: ${inputType}!`);
			args.push(`input: $input${index}`);
		}

		return `m${index}: ${field}(${args.join(', ')}) { success }`;
	});

	await linear(`mutation(${params.join(', ')}) { ${fields.join(' ')} }`, variables);
};
