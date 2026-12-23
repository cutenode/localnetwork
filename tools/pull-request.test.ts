import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { type Step, load, runSteps, standIns } from './policy/run-steps.ts';

const script = join(import.meta.dirname, 'pull-request.sh');

const REPO = 'cutenode/localnetwork';

const ENDPOINT = `repos/${REPO}/pulls/7`;

/** A pull request as GitHub's API and the pull_request event's `pull_request` both have it. */
const pull = (draft: boolean, labels: string[] = [], body = 'Fixes LOC-1637') => ({
	number: 7,
	draft,
	body,
	labels: labels.map((name) => ({ id: 1, name, color: 'ededed' })),
	head: { sha: 'abc' }
});

const scratch = mkdtempSync(join(tmpdir(), 'pull-request-'));

const event = join(scratch, 'event.json');

const gh = standIns();

afterAll(() => {
	gh.remove();
	rmSync(scratch, { recursive: true, force: true });
});

beforeEach(gh.reset);

/** The step's environment, for a run's `attempt` of an event with `inEvent`, while GitHub has `current` (none: a failed call). */
function environment(attempt: number, inEvent: ReturnType<typeof pull>, current?: ReturnType<typeof pull>) {
	writeFileSync(event, JSON.stringify({ action: 'synchronize', number: 7, pull_request: inEvent }));

	return {
		...gh.env,
		GITHUB_EVENT_PATH: event,
		GITHUB_RUN_ATTEMPT: String(attempt),
		GH_REPO: REPO,
		API: JSON.stringify(current ? { [ENDPOINT]: current } : {})
	};
}

const read = (...args: Parameters<typeof environment>) =>
	spawnSync(script, { encoding: 'utf8', env: environment(...args) });

describe('tools/pull-request.sh', () => {
	it("is the event's copy on a run's first attempt, without asking GitHub", () => {
		const { status, stdout } = read(1, pull(false, ['all-os']), pull(false));

		expect(status).toBe(0);
		expect(JSON.parse(stdout)).toEqual(pull(false, ['all-os']));
		expect(gh.calls()).toEqual([]);
	});

	it("is GitHub's current copy on a re-run, which gets the same event", () => {
		const { stdout } = read(2, pull(false), pull(false, ['queue-checks'], 'Fixes LOC-1637\nBudget-Raise: x'));

		expect(JSON.parse(stdout)).toEqual(pull(false, ['queue-checks'], 'Fixes LOC-1637\nBudget-Raise: x'));
	});

	it("is GitHub's current copy when the event says draft, as #211's push did a second before it was ready", () => {
		expect(JSON.parse(read(1, pull(true), pull(false)).stdout)).toEqual(pull(false));
	});

	it('fails when GitHub does', () => {
		const { status, stderr } = read(2, pull(false));

		expect(status).toBe(1);
		expect(stderr).toContain(`gh api ${ENDPOINT} failed`);
	});
});

describe("ci.yml's pr step", () => {
	const steps = load<{ jobs: { changes: { steps: Step[] } } }>('.github/workflows/ci.yml').jobs.changes.steps;

	const step = steps.find(({ id }) => id === 'pr');

	if (step === undefined) throw new Error("ci.yml's changes job has no pr step");

	const outputs = (...args: Parameters<typeof environment>) =>
		runSteps([step], environment(...args), { 'github.repository': REPO, 'github.token': 'token' }).outputs;

	it('reads the draft flag and the labels from the event', () => {
		expect(outputs(1, pull(false, ['web', 'all-os']))).toEqual({
			draft: 'false',
			all_os: 'true',
			queue_checks: 'false'
		});
	});

	it('reads them from GitHub on a re-run', () => {
		expect(outputs(2, pull(false), pull(false, ['queue-checks']))).toEqual({
			draft: 'false',
			all_os: 'false',
			queue_checks: 'true'
		});
	});
});
