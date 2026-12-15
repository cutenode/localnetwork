import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { type Step, load, runSteps, standIns } from './run-steps.ts';

interface Job {
	needs: string[];
	if: string;
	environment: string;
	permissions: Record<string, string>;
	steps: Step[];
}

// ci.yml's production job, which moves the branch Railway deploys (LOC-1502).
const job = load<{ jobs: { production: Job } }>('.github/workflows/ci.yml').jobs.production;

const SHA = '1918b3ee9e0c0ffee0c0ffee0c0ffee0c0ffee00';

// gh prints the compare's status from COMPARE, for the endpoint the step should ask; git records its
// arguments in CALLS.
const bin = standIns({
	gh: [
		'#!/usr/bin/env node',
		`if (process.argv[3] !== "repos/cutenode/localnetwork/compare/production...${SHA}") process.exit(1);`,
		'process.stdout.write(process.env.COMPARE + "\\n");',
		''
	].join('\n'),
	git: [
		'#!/usr/bin/env node',
		"require('node:fs').appendFileSync(process.env.CALLS, JSON.stringify(process.argv.slice(2)) + '\\n');",
		''
	].join('\n')
});

afterAll(bin.remove);

beforeEach(bin.reset);

const move = (compare: string) =>
	runSteps(
		job.steps,
		{ ...bin.env, COMPARE: compare },
		{ 'github.token': 'token', 'github.repository': 'cutenode/localnetwork', 'github.sha': SHA }
	);

describe("ci.yml's production job", () => {
	it('runs only on a push to main, once CI passed (skipped) and HappyView deployed', () => {
		expect(job.needs).toContain('passed');
		expect(job.if).toBe(
			"${{ !cancelled() && github.event_name == 'push' && github.ref == 'refs/heads/main' && needs.passed.result == 'skipped' }}"
		);
	});

	it('pushes with the deploy key from the environment only main can use, and reads with its own token', () => {
		expect(job.environment).toBe('production-branch');
		expect(job.permissions).toEqual({ contents: 'read' });
		expect(job.steps[0].with?.['ssh-key']).toBe('${{ secrets.PRODUCTION_DEPLOY_KEY }}');
	});

	it('fast-forwards production to the pushed commit, never forcing', () => {
		move('ahead');

		expect(bin.calls()).toEqual([['push', 'origin', `${SHA}:refs/heads/production`]]);
	});

	it.each(['identical', 'behind'])('leaves production alone when it already has the commit (%s)', (compare) => {
		move(compare);

		expect(bin.calls()).toEqual([]);
	});

	it("fails when production has commits main doesn't", () => {
		expect(() => move('diverged')).toThrow(/Command failed/);
		expect(bin.calls()).toEqual([]);
	});
});
