import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { fakePull, world } from '../linear/fakes.ts';
import type { Pull } from '../linear/stacks.ts';
import { page } from './page.ts';
import { type Run, SCREENSHOTS, plan } from './plan.ts';

const SHA = 'abcdef1234567890abcdef1234567890abcdef12';

const pulls = (...nodes: Pull[]) => ({
	repository: { pullRequests: { nodes, pageInfo: { hasNextPage: false, endCursor: null } } }
});

const run = (extra: Partial<Run> = {}): Run => ({
	id: 77,
	name: 'CI',
	event: 'pull_request',
	conclusion: 'failure',
	head_sha: SHA,
	html_url: 'https://github.com/cutenode/localnetwork/actions/runs/77',
	...extra
});

const sameRepo = fakePull(5, 'main', 'bnb/broken-story', { headRefOid: SHA });

const fork = fakePull(6, 'main', 'patch-1', {
	headRefOid: SHA,
	headRepository: { nameWithOwner: 'someone/localnetwork' }
});

const elsewhere = fakePull(7, 'main', 'bnb/other');

const planned = (given: Run, ...open: Pull[]) => {
	const { github, sent } = world({ 'pullRequests(states: OPEN': pulls(...open) });

	return { result: plan({ workflow_run: given }, github), sent };
};

describe('plan', () => {
	it("publishes a CI run's story screenshots, reports and link previews on the open pull request whose head it ran", async () => {
		expect(await planned(run(), sameRepo, elsewhere).result).toEqual({
			artifacts:
				'story-screenshot-diffs* lighthouse-summary budgets-summary web-size-summary localtoolbox-size-summary web-patch-coverage localtoolbox-patch-coverage rust-coverage fuzz-coverage-report dependency-review-summary link-previews',
			pulls: [5],
			sha: SHA,
			run: 77
		});
	});

	it("finds a fork's pull request by its head as well", async () => {
		expect((await planned(run(), fork, elsewhere).result)?.pulls).toEqual([6]);
	});

	it('publishes nothing once the head has moved past the run', async () => {
		expect(await planned(run(), elsewhere).result).toBeUndefined();
	});

	it('asks GitHub nothing for a merge group, a push or a redraw that failed', async () => {
		for (const given of [
			run({ event: 'merge_group' }),
			run({ event: 'push' }),
			run({ name: 'Web story screenshots', event: 'workflow_dispatch', conclusion: 'failure' }),
			run({ name: 'PR issue' })
		]) {
			const { result, sent } = planned(given, sameRepo);

			expect(await result).toBeUndefined();
			expect(sent).toEqual([]);
		}
	});

	it("publishes a redraw's changed stories on the branch's pull request", async () => {
		const redraw = run({ name: 'Web story screenshots', event: 'workflow_dispatch', conclusion: 'success' });

		expect(await planned(redraw, sameRepo).result).toEqual({
			artifacts: 'story-redraws',
			pulls: [5],
			sha: SHA,
			run: 77
		});
	});
});

describe('a broken story', () => {
	let scratch = '';

	afterEach(() => rmSync(scratch, { recursive: true, force: true }));

	// The same run, as CI gives it for a fork's pull request and for one from a branch here.
	it.each([
		['a fork', fork],
		['a branch here', sameRepo]
	])("shows on %s's pull request, on its head commit", async (_, pull) => {
		scratch = mkdtempSync(join(tmpdir(), 'pr-artifacts-'));

		const shot = (role: string) => {
			const file = join(
				scratch,
				'story-screenshot-diffs-1/src/lib/Broken.stories.svelte',
				`Broken-1-${role}-storybook.png`
			);

			mkdirSync(dirname(file), { recursive: true });
			writeFileSync(file, `${role} image`);
		};

		for (const role of ['expected', 'actual', 'diff']) shot(role);

		const result = await planned(run(), pull, elsewhere).result;
		const html = page(SCREENSHOTS, scratch, run());

		expect(result).toMatchObject({ pulls: [pull.number], sha: SHA });
		expect(html).toContain('<h2>src/lib/Broken.stories.svelte/Broken-1 (storybook)</h2>');
		expect(html).toContain(`data:image/png;base64,${Buffer.from('actual image').toString('base64')}`);
	});
});
