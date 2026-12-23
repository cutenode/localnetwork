import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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

// gh prints the compare with its status from COMPARE, for the endpoint the step should ask; git records its
// arguments in CALLS.
const bin = standIns({
	gh: [
		'#!/usr/bin/env node',
		`if (process.argv[3] !== "repos/cutenode/localnetwork/compare/production...${SHA}") process.exit(1);`,
		'process.stdout.write(JSON.stringify({ status: process.env.COMPARE }));',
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
	it('runs only on a push to main, once CI passed and HappyView deployed', () => {
		expect(job.needs).toContain('passed');
		expect(job.if).toBe(
			"${{ !cancelled() && github.event_name == 'push' && github.ref == 'refs/heads/main' && needs.passed.result == 'success' }}"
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
		'needs.passed.result': 'success'
	};

	it('moves production after a push to main whose checks passed', () => {
		expect(runs(PASSED)).toBe(true);
	});

	// A run cancelled by hand, whatever "CI passed" ended as.
	it.each(['success', 'cancelled'])('leaves production alone in a cancelled run ("CI passed" %s)', (result) => {
		expect(runs({ ...PASSED, cancelled: true, 'needs.passed.result': result })).toBe(false);
	});

	// "CI passed" fails when a job failed, was cancelled, or was skipped with work to do, and it's
	// never skipped (LOC-1668), so a skipped one means it never got to run.
	it.each(['failure', 'cancelled', 'skipped'])('leaves production alone when "CI passed" ended %s', (result) => {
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

		expect(bin.calls()).toEqual([
			['fetch', '--no-tags', '--unshallow', 'origin', 'production'],
			['push', 'origin', `${SHA}:refs/heads/production`]
		]);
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

// The stand-in git above can't see what real git refuses: run 49747892580's push was rejected ("fetch first")
// because the checkout had main's tip alone, not production's commit (LOC-1554).
describe("ci.yml's production job, with real git", () => {
	const scratch = mkdtempSync(join(tmpdir(), 'production-job-'));
	const remote = join(scratch, 'remote.git');
	const clone = join(scratch, 'clone');
	const start = process.cwd();

	const git = (cwd: string, ...args: string[]) =>
		execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
			cwd,
			encoding: 'utf8'
		}).trim();

	const ahead = standIns({ gh: '#!/usr/bin/env node\nprocess.stdout.write(JSON.stringify({ status: "ahead" }));\n' });

	afterAll(() => {
		ahead.remove();
		rmSync(scratch, { recursive: true, force: true });
	});

	it('fast-forwards production from the shallow checkout the job gets', () => {
		// A remote whose production is two commits behind main.
		const work = join(scratch, 'work');

		mkdirSync(join(work, '.railway'), { recursive: true });
		cpSync(join(import.meta.dirname, '../gh-api.sh'), join(work, 'tools/gh-api.sh'));
		git(work, 'init', '--quiet', '--initial-branch', 'main');

		for (const n of ['1', '2', '3']) {
			writeFileSync(join(work, '.railway/railway.ts'), n);
			git(work, 'add', '--all');
			git(work, 'commit', '--quiet', '--message', n);
		}

		git(work, 'branch', 'production', 'HEAD~2');
		git(scratch, 'clone', '--quiet', '--bare', work, remote);
		// GitHub serves partial clones; a local remote only when asked.
		git(remote, 'config', 'uploadpack.allowFilter', 'true');

		const sha = git(work, 'rev-parse', 'main');

		// The checkout, as actions/checkout ran it in that run: main's tip alone, without its files.
		expect(job.steps[0].with?.['fetch-depth']).toBeUndefined();
		git(scratch, 'init', '--quiet', clone);
		git(clone, 'remote', 'add', 'origin', `file://${remote}`);
		git(clone, 'config', '--local', 'gc.auto', '0');
		git(
			clone,
			'fetch',
			'--quiet',
			'--no-tags',
			'--filter=blob:none',
			'--depth=1',
			'origin',
			`+${sha}:refs/remotes/origin/main`
		);
		const { 'sparse-checkout': sparse, 'sparse-checkout-cone-mode': cone } = job.steps[0].with ?? {};

		git(
			clone,
			'sparse-checkout',
			'set',
			...(String(cone) === 'false' ? ['--no-cone'] : []),
			...String(sparse).trim().split('\n')
		);
		git(clone, 'checkout', '--quiet', '--force', '-B', 'main', 'refs/remotes/origin/main');

		// From the checkout, so the step finds only the scripts the sparse checkout has.
		process.chdir(clone);

		try {
			runSteps(
				job.steps,
				{ ...process.env, ...ahead.env, GIT_DIR: join(clone, '.git') },
				{ 'github.token': 'token', 'github.repository': 'cutenode/localnetwork', 'github.sha': sha }
			);
		} finally {
			process.chdir(start);
		}

		expect(git(remote, 'rev-parse', 'production')).toBe(sha);
	});
});
