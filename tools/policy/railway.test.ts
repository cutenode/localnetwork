import { readFileSync } from 'node:fs';
import { createRailwayContext, project } from 'railway/iac';
import { describe, expect, it } from 'vitest';
import railway from '../../.railway/railway.ts';

const website = async () => {
	const { resources } = await railway(createRailwayContext(), project);

	return resources?.flat().find((resource) => resource.address === 'service.localnetwork');
};

describe('the Railway project', () => {
	it("names the website's variables that are set by hand on Railway, so applying it keeps them", async () => {
		expect(await website()).toEqual(
			expect.objectContaining({ variables: expect.objectContaining({ USERINPUT_SPACE: { type: 'preserve' } }) })
		);
	});

	// Waiting on check suites waits on scheduled runs on the commit too, which skipped deploys (LOC-1502).
	it('deploys the production branch CI fast-forwards, without waiting on check suites', async () => {
		expect(await website()).toEqual(
			expect.objectContaining({
				source: { type: 'github', repo: 'cutenode/localnetwork', branch: 'production', checkSuites: false }
			})
		);
	});

	// HappyView only answers the host its own `PUBLIC_URL` names, so locallibrary can't read another
	// one than the website's. Checked here rather than in the Rust tests, so an edit to the project
	// runs no Rust job (LOC-1463).
	it('deploys the website with the HappyView locallibrary reads', async () => {
		const rust = readFileSync('crates/locallibrary/src/atmosphere/directory.rs', 'utf8');
		const [, read] = /^pub const HAPPYVIEW_URL: &str = "([^"]+)";$/m.exec(rust) ?? [];

		expect(read).toMatch(/^https:\/\//);
		expect(await website()).toEqual(
			expect.objectContaining({
				variables: expect.objectContaining({ HAPPYVIEW_URL: { type: 'literal', value: read } })
			})
		);
	});
});
