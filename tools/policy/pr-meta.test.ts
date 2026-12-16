// pr-meta.yml runs with a token that can write and the Linear key, for forks' pull requests too, so
// it has to keep to what its header says: started by workflow_run alone, only the default branch
// checked out, and nothing from the pull request in a step's command or inputs.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

interface Step {
	uses?: string;
	run?: string;
	with?: Record<string, string | boolean>;
	env?: Record<string, string>;
}

interface Job {
	if: string;
	permissions: Record<string, string>;
	steps: Step[];
}

const text = readFileSync(resolve(import.meta.dirname, '../../.github/workflows/pr-meta.yml'), 'utf8');

interface Workflow {
	on: { workflow_run: { workflows: string[]; types: string[] } };
	permissions: Record<string, string>;
	jobs: Record<string, Job>;
}

const workflow: Workflow = parse(text);

const steps = Object.values(workflow.jobs).flatMap((job) => job.steps);

describe('the PR meta workflow', () => {
	it('starts only when a PR issue or CI run finishes', () => {
		expect(workflow.on).toEqual({ workflow_run: { workflows: ['PR issue', 'CI'], types: ['completed'] } });
	});

	it('gives the token nothing by default, and its job only what it reads and the pull request it writes', () => {
		expect(workflow.permissions).toEqual({});
		expect(Object.values(workflow.jobs).map((job) => job.permissions)).toEqual([
			{ contents: 'read', 'pull-requests': 'write', actions: 'read', checks: 'read' }
		]);
	});

	it("checks out only the default branch, without keeping the token, and runs pull requests' events alone", () => {
		const checkouts = steps.filter(({ uses }) => uses?.startsWith('actions/checkout@'));

		expect(checkouts.map((step) => step.with)).toEqual([
			{ ref: '${{ github.event.repository.default_branch }}', 'persist-credentials': false }
		]);
		expect(Object.values(workflow.jobs).map((job) => job.if)).toEqual([
			"github.event.workflow_run.event == 'pull_request'"
		]);
	});

	it('passes nothing from the run that started it to a step, and the Linear key to one step only', () => {
		const inputs = steps.map(({ run, with: given, env }) => JSON.stringify({ run, given, env }));

		expect(inputs.filter((input) => input.includes('workflow_run'))).toEqual([]);
		expect(inputs.filter((input) => input.includes('secrets.'))).toHaveLength(1);
		expect(steps.at(-1)?.run).toBe('node tools/pr-meta/cli.ts enrich');
	});
});
