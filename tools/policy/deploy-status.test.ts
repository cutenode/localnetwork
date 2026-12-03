import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';

const repo = resolve(import.meta.dirname, '../..');

const workflow = parse(readFileSync(resolve(repo, '.github/workflows/deploy-status.yml'), 'utf8'));

const step = workflow.jobs.issue.steps[0];

// GitHub, as the step uses it through gh: `issue list` answers with ISSUES, and every other call is
// written to CALLS, one JSON array of arguments a line.
const bin = mkdtempSync(join(tmpdir(), 'deploy-status-'));

const calls = join(bin, 'calls');

afterAll(() => rmSync(bin, { recursive: true, force: true }));

writeFileSync(
	join(bin, 'gh'),
	[
		'#!/usr/bin/env node',
		'const args = process.argv.slice(2);',
		"if (args[0] === 'issue' && args[1] === 'list') process.stdout.write(process.env.ISSUES);",
		"else require('node:fs').appendFileSync(process.env.CALLS, JSON.stringify(args) + '\\n');",
		''
	].join('\n')
);

chmodSync(join(bin, 'gh'), 0o755);

beforeEach(() => rmSync(calls, { force: true }));

const SERVER = 'https://github.com';

const SHA = '06b590515f92f2b50b6caea1e000eb6f32085cbb';

const TARGET = 'https://railway.com/project/31ee6b1f?environmentId=befeae48';

const MERGE = 'Merge pull request #807 from cutenode/dependabot/dependencies-678b280d76\n\nBump the group';

const OPEN = { number: 806, title: 'Production deploy skipped or failed' };

// Another issue labelled ci, such as a weekly run's.
const WEEKLY = { number: 790, title: 'Weekly locallibrary-scheduled run failed' };

/** Runs the workflow's own step as the runner does, for Railway's status, with these issues open. */
const run = (STATE: string, DESCRIPTION: string, open: { number: number; title: string }[], MESSAGE = MERGE) => {
	execFileSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', step.run], {
		env: {
			PATH: `${bin}:${process.env.PATH}`,
			CALLS: calls,
			ISSUES: JSON.stringify(open),
			GH_REPO: 'cutenode/localnetwork',
			STATE,
			DESCRIPTION,
			SHA,
			MESSAGE,
			TARGET,
			SERVER,
			TITLE: step.env.TITLE
		}
	});

	// SAFETY: the stand-in gh above writes each line as JSON.stringify of its string arguments.
	return existsSync(calls)
		? readFileSync(calls, 'utf8')
				.trim()
				.split('\n')
				.map((line) => JSON.parse(line) as string[])
		: [];
};

const commit = `${SERVER}/cutenode/localnetwork/commit/${SHA}`;

const from = `${commit} (from ${SERVER}/cutenode/localnetwork/pull/807)`;

const body = (description: string, what = from) =>
	`Railway reported "${description}" for ${what}.\n\n${TARGET}\n\nThe live site keeps serving the last deploy that succeeded.`;

describe('the deploy status issue', () => {
	it('stays open when Railway had nothing to deploy', () => {
		expect(run('success', 'No deployment needed - watched paths not modified', [OPEN])).toEqual([]);
	});

	it('closes when a deploy goes out', () => {
		expect(run('success', 'Success - locallibrary.localnetwork.computer', [WEEKLY, OPEN])).toEqual([
			['issue', 'close', '806', '--comment', `Deployed again: ${from}`]
		]);
	});

	it('is left alone by a deploy when none is open', () => {
		expect(run('success', 'Success - locallibrary.localnetwork.computer', [WEEKLY])).toEqual([]);
	});

	it('opens for a failed deploy, with its pull request and what the site still runs', () => {
		expect(run('failure', 'Deployment failed', [WEEKLY])).toEqual([
			[
				'issue',
				'create',
				'--title',
				'Production deploy skipped or failed',
				'--label',
				'ci',
				'--label',
				'web',
				'--body',
				body('Deployment failed')
			]
		]);
	});

	it('gets a comment for each failure while one is open', () => {
		expect(run('failure', 'Skipped - CI check suite failed', [OPEN])).toEqual([
			['issue', 'comment', '806', '--body', body('Skipped - CI check suite failed')]
		]);
	});

	it('names no pull request for a commit that came from none', () => {
		expect(run('error', 'Deployment failed', [OPEN], 'Revert a change\n\nMerge pull request #1 later')).toEqual([
			['issue', 'comment', '806', '--body', body('Deployment failed', commit)]
		]);
	});
});
