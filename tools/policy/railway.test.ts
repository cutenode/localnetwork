import { createRailwayContext, project } from 'railway/iac';
import { describe, expect, it } from 'vitest';
import railway from '../../.railway/railway.ts';

describe('the Railway project', () => {
	it("names the website's variables that are set by hand on Railway, so applying it keeps them", async () => {
		const { resources } = await railway(createRailwayContext(), project);

		expect(resources?.flat()).toContainEqual(
			expect.objectContaining({
				address: 'service.localnetwork',
				variables: expect.objectContaining({ USERINPUT_SPACE: { type: 'preserve' } })
			})
		);
	});
});
