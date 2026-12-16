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

	// The job's `if`, read as GitHub would for a run in `state`: each `&&` term is `!cancelled()` or
	// `<context> == '<value>'`.
	const runs = (state: { cancelled: boolean } & Record<string, string | boolean>) =>
		/^\$\{\{ (.+) \}\}$/
			.exec(job.if)?.[1]
			.split(' && ')
			.every((term) => {
				if (term === '!cancelled()') return !state.cancelled;

				const [, name, value] = /^([\w.]+) == '([^']+)'$/.exec(term) ?? [];

				if (!name) throw new Error(`no reading for ${term}`);

				return state[name] === value;
			});

	const PASSED = {
		cancelled: false,
		'github.event_name': 'push',
		'github.ref': 'refs/heads/main',
		'needs.passed.result': 'skipped'
	};

	it('moves production after a push to main whose checks passed', () => {
		expect(runs(PASSED)).toBe(true);
	});

	// A newer push cancels the run (LOC-1527), and "CI passed" can then end skipped or cancelled.
	it.each(['skipped', 'cancelled'])('leaves production alone in a cancelled run ("CI passed" %s)', (result) => {
		expect(runs({ ...PASSED, cancelled: true, 'needs.passed.result': result })).toBe(false);
	});

	// "CI passed" runs, and fails, when a job failed, was cancelled, or was skipped with work to do.
	it.each(['failure', 'cancelled'])('leaves production alone when "CI passed" ended %s', (result) => {
		expect(runs({ ...PASSED, 'needs.passed.result': result })).toBe(false);
	});

	it.each([
		['github.event_name', 'merge_group'],
		['github.event_name', 'pull_request'],
		['github.ref', 'refs/heads/bnb/x']
	])('leaves production alone when %s is %s', (name, value) => {
		expect(runs({ ...PASSED, [name]: value })).toBe(false);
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
