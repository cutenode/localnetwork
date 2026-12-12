import { describe, expect, it } from 'vitest';
import { world } from './fakes.ts';
import { batch, client } from './graphql.ts';

describe('client', () => {
	it('sends the key as the Authorization header and returns the data', async () => {
		const { linear, sent } = world({ viewer: { viewer: { id: 'u' } } });

		await expect(linear('{ viewer { id } }')).resolves.toEqual({ viewer: { id: 'u' } });
		expect(sent[0]).toMatchObject({
			url: 'https://api.linear.app/graphql',
			authorization: 'lin_api_test',
			variables: {}
		});
	});

	it("fails with the API's errors, which never include the key", async () => {
		const { linear } = world({});

		const failure = linear('{ nothing }').catch((error: Error) => error.message);

		await expect(failure).resolves.toBe('https://api.linear.app/graphql: HTTP 400 [{"message":"no answer"}]');
		await expect(failure).resolves.not.toContain('lin_api_test');
	});

	it('fails on an error status without errors', async () => {
		const failing = async () => Response.json({ message: 'down' }, { status: 503 });

		await expect(client(failing, 'https://example.test', 'k')('{ a }')).rejects.toThrow(
			'https://example.test: HTTP 503 {"message":"down"}'
		);
	});
});

describe('batch', () => {
	it('sends every change in one mutation, each under its own alias', async () => {
		const { linear, mutations } = world({ mutation: {} });

		await batch(linear, [
			{ why: 'a', field: 'issueUpdate', id: 'i1', input: { assigneeId: null }, inputType: 'IssueUpdateInput' },
			{ why: 'b', field: 'gitAutomationStateDelete', id: 'g1' }
		]);

		expect(mutations()).toEqual([
			expect.objectContaining({
				query:
					'mutation($id0: String!, $input0: IssueUpdateInput!, $id1: String!) { m0: issueUpdate(id: $id0, input: $input0) { success } m1: gitAutomationStateDelete(id: $id1) { success } }',
				variables: { id0: 'i1', input0: { assigneeId: null }, id1: 'g1' }
			})
		]);
	});

	it('sends nothing for no changes', async () => {
		const { linear, sent } = world({});

		await batch(linear, []);

		expect(sent).toEqual([]);
	});
});
