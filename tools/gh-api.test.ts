import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { standIns } from './policy/run-steps.ts';

const script = join(import.meta.dirname, 'gh-api.sh');

// gh as it answers GitHub's replies: STATUS and BODY. Above 299 it prints the body, then
// `gh: HTTP <status>` on stderr, and fails, as gh api does for a body that isn't JSON.
const gh = standIns({
	gh: [
		'#!/usr/bin/env node',
		"require('node:fs').appendFileSync(process.env.CALLS, JSON.stringify(process.argv.slice(2)) + '\\n');",
		'process.stdout.write(process.env.BODY);',
		'if (Number(process.env.STATUS) > 299) { process.stderr.write(`gh: HTTP ${process.env.STATUS}\\n`); process.exit(1); }',
		''
	].join('\n')
});

afterAll(gh.remove);

beforeEach(gh.reset);

const call = (STATUS: number, BODY: string, args = ['repos/o/r/pulls/7']) =>
	spawnSync(script, args, { encoding: 'utf8', env: { ...gh.env, STATUS: String(STATUS), BODY } });

describe('tools/gh-api.sh', () => {
	it("prints GitHub's JSON reply, and passes gh its arguments", () => {
		const { status, stdout } = call(200, '[{"filename":"a"}][{"filename":"b"}]', [
			'--paginate',
			'repos/o/r/pulls/7/files'
		]);

		expect(status).toBe(0);
		expect(stdout).toBe('[{"filename":"a"}][{"filename":"b"}]');
		expect(gh.calls()).toEqual([['api', '--paginate', 'repos/o/r/pulls/7/files']]);
	});

	// A 5xx whose body isn't JSON, as #1207's run got on 2026-12-20, where gh's --jq printed only a parse error.
	it('fails with the HTTP status and the body of a reply that failed', () => {
		const { status, stdout, stderr } = call(503, 'Service Unavailable');

		expect(status).toBe(1);
		expect(stdout).toBe('');
		expect(stderr).toBe("gh api repos/o/r/pulls/7 failed: gh: HTTP 503\nGitHub's reply:\nService Unavailable\n");
	});

	it("fails on a reply that passed but isn't JSON, with its body", () => {
		const { status, stdout, stderr } = call(200, 'Server Error');

		expect(status).toBe(1);
		expect(stdout).toBe('');
		expect(stderr).toBe("gh api repos/o/r/pulls/7 answered, but the reply isn't JSON\nGitHub's reply:\nServer Error\n");
	});
});
