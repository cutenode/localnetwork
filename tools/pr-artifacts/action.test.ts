// .github/actions/pr-artifact's script, over a folder of two pages, run with a stand-in gh that answers each pull request's head
// from HEADS ("<number>=<sha> ...") and fails a publish when FAIL is set.
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { parse } from 'yaml';

const action: { runs: { steps: { run: string }[] } } = parse(
	readFileSync(join(import.meta.dirname, '../../.github/actions/pr-artifact/action.yml'), 'utf8')
);

const SHA = 'abcdef1234567890abcdef1234567890abcdef12';

let scratch = '';

beforeEach(() => {
	scratch = mkdtempSync(join(tmpdir(), 'pr-artifact-'));
	writeFileSync(
		join(scratch, 'gh'),
		`#!/usr/bin/env bash
echo "$*" >> "${scratch}/calls"
if [ "$2" = --method ]; then [ -z "$FAIL" ]; exit; fi
for head in $HEADS; do [ "repos/o/r/pulls/\${head%%=*}" = "$2" ] && echo "{\\"head\\": {\\"sha\\": \\"\${head#*=}\\"}}" && exit 0; done
exit 1
`
	);
	chmodSync(join(scratch, 'gh'), 0o755);
	mkdirSync(join(scratch, 'pages'));
	writeFileSync(join(scratch, 'pages/Story screenshots.html'), '');
	writeFileSync(join(scratch, 'pages/Lighthouse.html'), '');
});

afterEach(() => rmSync(scratch, { recursive: true, force: true }));

const publish = (pulls: string, heads: string, fail = '') => {
	const { status, stdout } = spawnSync('bash', ['-eo', 'pipefail', '-c', action.runs.steps[0].run], {
		encoding: 'utf8',
		env: {
			PATH: `${scratch}:${process.env.PATH}`,
			GH_REPO: 'o/r',
			PULLS: pulls,
			PAGES: join(scratch, 'pages'),
			SHA,
			HEADS: heads,
			FAIL: fail
		}
	});

	const calls = readFileSync(join(scratch, 'calls'), 'utf8').trim().split('\n');

	return { status, stdout, puts: calls.filter((call) => call.startsWith('api --method PUT')) };
};

it("publishes on each pull request whose head is still the run's commit, and skips one that moved on", () => {
	const { status, stdout, puts } = publish('5 6', `5=${SHA} 6=0123`);

	expect(status).toBe(0);

	const put = (name: string, file: string) =>
		`api --method PUT -H X-GitHub-Api-Version: 2026-03-10 repos/o/r/pulls/5/artifacts/${name} -f type=embedded_html -F body=@${join(scratch, 'pages', file)} -f commit_oid=${SHA} --silent`;

	expect(puts).toEqual([put('Lighthouse', 'Lighthouse.html'), put('Story%20screenshots', 'Story screenshots.html')]);
	expect(stdout).toContain(`::notice::#6's head is 0123 now, past ${SHA}, so its pages aren't published`);
});

it("only warns when a publish fails or a pull request's head can't be read", () => {
	const { status, stdout } = publish('5 7', `5=${SHA}`, 'yes');

	expect(status).toBe(0);
	expect(stdout).toContain("::warning::Couldn't publish Lighthouse on #5");
	expect(stdout).toContain("::warning::Couldn't publish Story screenshots on #5");
	expect(stdout).toContain("::warning::Couldn't read #7's head");
});
