// `node tools/queue/cli.ts`, on a merge queue group: prints `tested=true` or `tested=false` for the
// step's outputs, and why to the log. windows.ts says what it compares. `node tools/queue/cli.ts
// passes ...` prints a pull request's pass keys, `group-passed ...` whether a group's pull request
// saved a pass for one of its jobs (passes.ts), `wiring ...` the jobs a pull request's change to
// a reusable workflow can fail (wiring.ts), and `codeql-unchanged` the CodeQL languages that the
// NUL-separated files on stdin leave alone (codeql.ts). Only those four load the root's
// dependencies: the Windows step runs on Node alone.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { text } from 'node:stream/consumers';
import type { Outcome } from '../outcome.ts';
import { windowsTested } from './windows.ts';

const { GITHUB_REPOSITORY: repo = '', GITHUB_SHA: sha = '', HEAD_REF: headRef = '' } = process.env;

const get = (path: string) =>
	execFileSync('gh', ['api', `repos/${repo}/${path}`], { encoding: 'utf8', maxBuffer: 1 << 28 });

async function printed(module: string) {
	// SAFETY: passes.ts and wiring.ts both export a `run` of this shape.
	const { run } = (await import(module)) as { run: (args: string[]) => Outcome };
	const { lines, ok } = run(process.argv.slice(2));

	for (const line of lines) console.log(line);

	process.exitCode = ok ? 0 : 1;
}

async function group() {
	const { LEAVES, groupPassed, passKey } = await import('./passes.ts');
	const [, name = '', commit = '', runnerFile = ''] = process.argv.slice(2);

	if (!(name in LEAVES))
		throw new Error(`usage: cli.ts group-passed <${Object.keys(LEAVES).join('|')}> <commit> <runner-file>`);

	// SAFETY: checked just above.
	const key = passKey(commit, name as keyof typeof LEAVES, readFileSync(runnerFile, 'utf8').trim());
	const verdict = groupPassed(key, { repo, headRef }, get);

	console.error(
		verdict.passed
			? `::notice title=Passed earlier::${name} passed on the same inputs in ${verdict.ref}'s run (${key}).`
			: `::notice title=${name} runs::${verdict.why}`
	);

	process.stdout.write(`passed=${verdict.passed}\n`);
}

async function codeqlUnchanged() {
	const { unchanged } = await import('./codeql.ts');
	const files = (await text(process.stdin)).split('\0').filter(Boolean);
	// The filters' globs are written for ordinary paths, so a name with a newline or another control
	// character gets every language analyzed rather than trusted to match.
	const odd = files.find((file) => /\p{Cc}/u.test(file));

	if (odd !== undefined) console.error(`Analyzing every language for ${JSON.stringify(odd)}`);
	process.stdout.write(`unchanged=${JSON.stringify(odd === undefined ? unchanged(files) : [])}\n`);
}

function windows() {
	const verdict = windowsTested({ sha, repo, workflowsChanged: process.env.WORKFLOWS_CHANGED }, get);

	console.error(
		verdict.tested
			? `::notice title=Windows skipped::${verdict.run} passed it on the same files`
			: `::notice title=Windows runs::${verdict.why}`
	);

	process.stdout.write(`tested=${verdict.tested}\n`);
}

const [, , command] = process.argv;

if (command === 'passes') await printed('./passes.ts');
else if (command === 'wiring') await printed('./wiring.ts');
else if (command === 'group-passed') await group();
else if (command === 'codeql-unchanged') await codeqlUnchanged();
else windows();
