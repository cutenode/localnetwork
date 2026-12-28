// Runs a workflow job's steps as the runner does, for tests of their shell: each `run` under bash with
// pipefail and its own GITHUB_OUTPUT, each local action's step with its inputs filled in, and every
// `${{ <expression> }}` taken from the context and the earlier steps' outputs. Other actions (a
// checkout) are skipped, and a step with `continue-on-error` that fails doesn't stop the rest (a
// timeout, or one that can't start, still does). `commands` and `stopTokens` read a log's workflow
// commands, for tests of what a step prints.
import { type SpawnSyncOptionsWithStringEncoding, type SpawnSyncReturns, spawnSync } from 'node:child_process';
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
	'continue-on-error'?: boolean;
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

/**
 * What a step wrote to GITHUB_OUTPUT: `name=value` lines, and `name<<delimiter` blocks, split at
 * whichever of `=` and `<<` comes first. Lines end at `\n` alone, as on the Linux runner, so a CRLF
 * delimiter is `EOF\r`. Blank lines are skipped, and any other line, or an empty name or delimiter,
 * throws, as the runner fails the step.
 */
function outputs(text: string) {
	const lines = text.split('\n');
	const found: Context = {};

	for (let at = 0; at < lines.length; at++) {
		const line = lines[at];

		if (line === '') continue;

		const equals = line.indexOf('=');
		const heredoc = line.indexOf('<<');
		const isHeredoc = heredoc !== -1 && (equals === -1 || heredoc < equals);
		const split = isHeredoc ? heredoc : equals;
		const [name, rest] = [line.slice(0, split), line.slice(split + (isHeredoc ? 2 : 1))];

		if (split === -1 || name === '' || (isHeredoc && rest === ''))
			throw new Error(`GITHUB_OUTPUT's line ${JSON.stringify(line)} is neither name=value nor name<<delimiter`);

		if (!isHeredoc) {
			found[name] = rest;
			continue;
		}

		const end = lines.indexOf(rest, at + 1);

		if (end === -1) throw new Error(`${name}'s delimiter ${JSON.stringify(rest)} never closes`);

		found[name] = lines.slice(at + 1, end).join('\n');
		at = end;
	}

	return found;
}

/** A step's outputs, and what it printed on stdout. */
interface Ran {
	outputs: Context;
	log: string;
}

/** A step's run, and whether it passed: `steps.<id>.outcome`. */
interface Attempt extends Ran {
	outcome: 'success' | 'failure';
}

// How long a step may run, so a stand-in that hangs fails its test rather than blocking the worker.
const STEP_TIMEOUT = 30_000;

/**
 * spawnSync in a process group of its own, SIGKILLed past `timeout` (30 s unless set), and the group
 * SIGKILLed once it ends however it ended: a TERM trap can't keep it running, and a process it started
 * in its group can't outlive it.
 */
export function spawnGroup(file: string, args: string[], options: SpawnSyncOptionsWithStringEncoding) {
	// spawnSync takes `detached` as spawn does (a new session and process group for the child), though
	// neither its docs nor its types list it. The test that a timeout kills what a step started fails
	// should that stop.
	const grouped: SpawnSyncOptionsWithStringEncoding & { detached: true } = {
		timeout: STEP_TIMEOUT,
		...options,
		detached: true,
		killSignal: 'SIGKILL'
	};

	const ran = spawnSync(file, args, grouped);

	// A child that never started has no group (pid 0), and `-0` would be ours.
	if (ran.pid !== 0) {
		try {
			process.kill(-ran.pid, 'SIGKILL');
		} catch {
			// The group ended with its leader (ESRCH), the one way this fails for a group of our own.
		}
	}

	return ran;
}

/** A step that ran and failed, with what it printed. */
class StepFailed extends Error {
	readonly stdout: string;
	readonly stderr: string;

	constructor(run: string, { status, signal, stdout, stderr }: SpawnSyncReturns<string>) {
		super(`Command failed: bash -c ${run} (${signal ?? `exit ${status}`})\n${stderr}`);
		this.stdout = stdout;
		this.stderr = stderr;
	}
}

/** What the steps `run` runs printed on stderr as one failed. Any other error is thrown on. */
export function stderrOf(run: () => void) {
	try {
		run();
	} catch (cause) {
		if (cause instanceof StepFailed) return cause.stderr;

		throw cause;
	}

	throw new Error("The steps didn't fail");
}

function bash(run: string, env: Context, goesOn: boolean, timeout: number): Attempt {
	const scratch = mkdtempSync(join(tmpdir(), 'step-'));
	const output = join(scratch, 'output');

	writeFileSync(output, '');

	try {
		const ran = spawnGroup('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', run], {
			encoding: 'utf8',
			env: { ...env, GITHUB_OUTPUT: output },
			timeout
		});

		// One that never started is the harness's, not the step's, and one that errored otherwise hung past
		// its timeout or flooded spawnSync's buffer.
		if (ran.error) throw ran.error;

		if (ran.status === 0)
			return { outputs: outputs(readFileSync(output, 'utf8')), log: ran.stdout, outcome: 'success' };

		// Thrown before its outputs are read. One that goes on keeps what it wrote to GITHUB_OUTPUT before it
		// failed, as the runner does.
		if (!goesOn) throw new StepFailed(run, ran);

		return { outputs: outputs(readFileSync(output, 'utf8')), log: ran.stdout, outcome: 'failure' };
	} finally {
		rmSync(scratch, { recursive: true, force: true });
	}
}

function action(uses: string, inputs: Context, env: Context, context: Context, timeout: number): Ran {
	const { inputs: declared = {}, runs } = load<Action>(join(uses, 'action.yml'));

	const own = Object.fromEntries(
		Object.entries(declared).map(([name, input]) => [`inputs.${name}`, inputs[name] ?? input.default])
	);

	return runSteps(runs.steps, env, { ...context, ...own }, timeout);
}

/** Runs `step`. One with `continue-on-error` that fails gives what it printed, as the runner goes on. */
function attempt(step: Step, env: Context, context: Context, timeout: number): Attempt {
	const goesOn = step['continue-on-error'] === true;

	if (!step.uses) return bash(String(step.run), { ...env, ...fillAll(step.env, context) }, goesOn, timeout);

	try {
		return { ...action(step.uses, fillAll(step.with, context), env, context, timeout), outcome: 'success' };
	} catch (cause) {
		if (!goesOn || !(cause instanceof StepFailed)) throw cause;

		// Unlike the runner's, a failed composite's log here holds only its failing step's stdout (the
		// error its steps threw carries no more), and it has no outputs.
		return { outputs: {}, log: cause.stdout, outcome: 'failure' };
	}
}

/**
 * Runs `steps` with `env` (PATH for stand-ins, say) and `context`, and returns the context they leave:
 * each step's outputs as `steps.<id>.outputs.<name>` and whether it passed as `steps.<id>.outcome`,
 * and its own outputs in `outputs` for an action's. `log` is what they printed on stdout, in order. A
 * `run` past `timeout` milliseconds is killed and throws. Unlike the runner, what a step leaves
 * running in its process group is killed when it ends, so one step can't serve the next.
 */
export function runSteps(steps: Step[], env: Context, context: Context, timeout = STEP_TIMEOUT) {
	const current = { ...context };
	let last: Context = {};
	let log = '';

	for (const step of steps) {
		if (step.uses && !step.uses.startsWith('./')) continue;

		const ran = attempt(step, env, current, timeout);

		last = ran.outputs;
		log += ran.log;

		const named = Object.entries(last).map(([name, value]) => [`steps.${step.id}.outputs.${name}`, value]);

		Object.assign(current, Object.fromEntries(named), { [`steps.${step.id}.outcome`]: ran.outcome });
	}

	return { context: current, outputs: last, log };
}

const STOP = /^::stop-commands::(.+)$/;

/** The tokens of the `::stop-commands::<token>` lines in `log`, in order. */
export function stopTokens(log: string): string[] {
	return logLines(log).flatMap((line) => STOP.exec(line)?.slice(1) ?? []);
}

/** `log`'s lines, ended by `\n`, `\r` or both, trimmed at the start as the runner reads them. */
function logLines(log: string) {
	return log.split(/\r\n|\r|\n/).map((untrimmed) => untrimmed.trimStart());
}

/**
 * The workflow commands a runner acts on in `log`, as the runner's two parsers read them, as best we
 * know: lines (ended by `\n`, `\r` or both) that start with `::` once trimmed or hold the older `##[`
 * anywhere, except those after `::stop-commands::<token>` up to a command named the token, in any case.
 * It errs toward reporting more.
 */
export function commands(log: string): string[] {
	const acted: string[] = [];
	let resume: string | undefined;

	for (const line of logLines(log)) {
		const stop = STOP.exec(line)?.[1];

		if (resume !== undefined) {
			// A command's name runs up to a space or `::`, or in the older syntax a space or `]`.
			const names = [/^::(.*?)(?: |::)/.exec(line)?.[1], /##\[(.*?)[ \]]/.exec(line)?.[1]];

			if (names.some((name) => name?.toLowerCase() === resume)) resume = undefined;
		} else if (stop !== undefined) resume = stop.toLowerCase();
		else if (line.startsWith('::') || line.includes('##[')) acted.push(line);
	}

	return acted;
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
