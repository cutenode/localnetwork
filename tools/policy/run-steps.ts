// Runs a workflow job's steps as the runner does, for tests of their shell: each `run` under bash with
// pipefail and its own GITHUB_OUTPUT, each local action's step with its inputs filled in, and every
// `${{ <expression> }}` taken from the context and the earlier steps' outputs. Other actions (a
// checkout) are skipped.
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parse } from 'yaml';

/** Values by expression or name. One nothing set is empty, as GitHub reads it. */
export type Context = Record<string, string | undefined>;

export interface Step {
	id?: string;
	uses?: string;
	with?: Record<string, string>;
	env?: Record<string, string>;
	run?: string;
}

interface Action {
	// An action without inputs leaves the key out.
	inputs?: Record<string, { default?: string }>;
	runs: { steps: Step[] };
}

const repo = resolve(import.meta.dirname, '../..');

/** A workflow or action file of this repository, parsed. */
// SAFETY: the repository's own YAML, which actionlint and tools/policy check the shape of.
export const load = <T>(path: string) => parse(readFileSync(resolve(repo, path), 'utf8')) as T;

const fill = (value: string, context: Context) =>
	value.replace(/\$\{\{ (.+?) \}\}/g, (_, expression: string) => context[expression] ?? '');

const fillAll = (values: Record<string, string> | undefined, context: Context) =>
	Object.fromEntries(Object.entries(values ?? {}).map(([name, value]) => [name, fill(String(value), context)]));

/** What a step wrote to GITHUB_OUTPUT: `name=value` lines, and `name<<delimiter` blocks. */
function outputs(text: string) {
	const lines = text.split('\n');
	const found: Context = {};

	for (let at = 0; at < lines.length; at++) {
		const [, name, delimiter] = /^([\w-]+)<<(.+)$/.exec(lines[at]) ?? [];

		if (delimiter) {
			const end = lines.indexOf(delimiter, at + 1);

			found[name] = lines.slice(at + 1, end).join('\n');
			at = end;
		} else if (lines[at].includes('=')) {
			const [key, ...value] = lines[at].split('=');

			found[key] = value.join('=');
		}
	}

	return found;
}

function bash(run: string, env: Context): Context {
	const scratch = mkdtempSync(join(tmpdir(), 'step-'));
	const output = join(scratch, 'output');

	writeFileSync(output, '');

	try {
		execFileSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', run], {
			env: { ...env, GITHUB_OUTPUT: output }
		});

		return outputs(readFileSync(output, 'utf8'));
	} finally {
		rmSync(scratch, { recursive: true, force: true });
	}
}

function action(uses: string, inputs: Context, env: Context, context: Context): Context {
	const { inputs: declared = {}, runs } = load<Action>(join(uses, 'action.yml'));

	const own = Object.fromEntries(
		Object.entries(declared).map(([name, input]) => [`inputs.${name}`, inputs[name] ?? input.default])
	);

	return runSteps(runs.steps, env, { ...context, ...own }).outputs;
}

/**
 * Runs `steps` with `env` (PATH for stand-ins, say) and `context`, and returns the context they leave:
 * each step's outputs as `steps.<id>.outputs.<name>`, and its own in `outputs` for an action's.
 */
export function runSteps(steps: Step[], env: Context, context: Context) {
	const current = { ...context };
	let last: Context = {};

	for (const step of steps) {
		if (step.uses && !step.uses.startsWith('./')) continue;

		last = step.uses
			? action(step.uses, fillAll(step.with, current), env, current)
			: bash(String(step.run), { ...env, ...fillAll(step.env, current) });

		const named = Object.entries(last).map(([name, value]) => [`steps.${step.id}.outputs.${name}`, value]);

		Object.assign(current, Object.fromEntries(named));
	}

	return { context: current, outputs: last };
}

/**
 * A folder for PATH with a stand-in for gh: `issue list`, `issue view` and `run view` print the ISSUES,
 * VIEW and RUN_VIEW variables, `api <endpoint>` prints that endpoint's answer from the API variable (a
 * JSON object by endpoint) and fails for one it doesn't have, and every other call is written to the
 * CALLS file, one JSON array of arguments a line, which `calls` reads back. `more` adds other stand-ins,
 * by name.
 */
export function standIns(more: Record<string, string> = {}) {
	const bin = mkdtempSync(join(tmpdir(), 'stand-ins-'));
	const file = join(bin, 'calls');

	const scripts = {
		gh: [
			'#!/usr/bin/env node',
			'const args = process.argv.slice(2);',
			'const answers = { "issue list": "ISSUES", "issue view": "VIEW", "run view": "RUN_VIEW" };',
			'const answer = answers[args.slice(0, 2).join(" ")];',
			'if (answer) process.stdout.write(process.env[answer]);',
			'else if (args[0] === "api") {',
			'  const found = JSON.parse(process.env.API ?? "{}")[args[1]];',
			'  if (found === undefined) process.exit(1);',
			'  process.stdout.write(JSON.stringify(found));',
			'}',
			"else require('node:fs').appendFileSync(process.env.CALLS, JSON.stringify(args) + '\\n');",
			''
		].join('\n'),
		...more
	};

	for (const [name, script] of Object.entries(scripts)) {
		writeFileSync(join(bin, name), script);
		chmodSync(join(bin, name), 0o755);
	}

	return {
		env: { PATH: `${bin}:${process.env.PATH}`, CALLS: file },
		reset: () => rmSync(file, { force: true }),
		remove: () => rmSync(bin, { recursive: true, force: true }),
		// SAFETY: the stand-in gh writes each line as JSON.stringify of its string arguments.
		calls: (): string[][] =>
			existsSync(file)
				? readFileSync(file, 'utf8')
						.trim()
						.split('\n')
						.map((line) => JSON.parse(line) as string[])
				: []
	};
}
