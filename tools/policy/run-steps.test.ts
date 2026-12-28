import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { commands, runSteps, stderrOf, stopTokens } from './run-steps.ts';

const env = { PATH: process.env.PATH };

/** Runs `use` with a scratch folder, removed after. */
function inScratch<T>(use: (scratch: string) => T) {
	const scratch = mkdtempSync(join(tmpdir(), 'run-steps-test-'));

	try {
		return use(scratch);
	} finally {
		rmSync(scratch, { recursive: true, force: true });
	}
}

/** A local action in `folder` with one step that runs `run`, as a step's `uses` names it. */
function action(folder: string, run: string) {
	writeFileSync(
		join(folder, 'action.yml'),
		`runs:\n  using: composite\n  steps:\n    - run: ${run}\n      shell: bash\n`
	);

	return `./${relative(resolve(import.meta.dirname, '../..'), folder)}`;
}

describe('running steps', () => {
	it("logs each step's stdout, in order", () => {
		expect(runSteps([{ run: 'echo a' }, { run: 'echo b' }], env, {}).log).toBe('a\nb\n');
	});

	it('goes on past a failed step that may fail, with its outcome', () => {
		const steps = [
			{ id: 'a', run: 'echo a; exit 1', 'continue-on-error': true },
			{ id: 'b', run: 'echo b' },
			{ run: 'echo "$A $B"', env: { A: '${{ steps.a.outcome }}', B: '${{ steps.b.outcome }}' } }
		];

		expect(runSteps(steps, env, {}).log).toBe('a\nb\nfailure success\n');
	});

	it('keeps the outputs a failed step that may fail wrote before it failed', () => {
		const steps = [{ id: 'a', run: 'echo x=1 >> "$GITHUB_OUTPUT"; exit 1', 'continue-on-error': true }];

		expect(runSteps(steps, env, {}).context['steps.a.outputs.x']).toBe('1');
	});

	it('reads name=value lines and delimited blocks, split at the first `=` or `<<`, a CRLF one to its `EOF\\r`', () => {
		const run = String.raw`printf 'x<<EOF\na\nb\nEOF\n\ny=1=2\n\nz=a<<b\na.b<<EOF\nc\nEOF\nv<<A<<B\nd\nA<<B\nw<<EOF\r\ne\r\nEOF\r\n' >> "$GITHUB_OUTPUT"`;

		expect(runSteps([{ run }], env, {}).outputs).toEqual({
			x: 'a\nb',
			y: '1=2',
			z: 'a<<b',
			'a.b': 'c',
			v: 'd',
			w: 'e\r'
		});
	});

	it.each(['nonsense', '<<<EOF', '<<EOF=x', '=x', 'x<<'])('fails on the output line %j', (line) => {
		expect(() => runSteps([{ run: `echo '${line}' >> "$GITHUB_OUTPUT"` }], env, {})).toThrow(
			`GITHUB_OUTPUT's line ${JSON.stringify(line)} is neither name=value nor name<<delimiter`
		);
	});

	it('fails, rather than hangs, on an output whose delimiter never closes', () => {
		const steps = [{ run: 'echo "x<<EOF" >> "$GITHUB_OUTPUT"; exit 1', 'continue-on-error': true }];

		expect(() => runSteps(steps, env, {})).toThrow(`x's delimiter "EOF" never closes`);
	});

	it('stops at a failed step that may not', () => {
		expect(() => runSteps([{ run: 'exit 1' }, { run: 'echo b' }], env, {})).toThrow(
			'Command failed: bash -c exit 1 (exit 1)'
		);
	});

	it('stops at a step past its timeout, even one that may fail', () => {
		expect(() => runSteps([{ run: 'sleep 5', 'continue-on-error': true }], env, {}, 100)).toThrow(
			'spawnSync bash ETIMEDOUT'
		);
	});

	it('kills a step past its timeout that traps TERM', () => {
		const started = performance.now();

		expect(() => runSteps([{ run: "trap '' TERM; sleep 30" }], env, {}, 100)).toThrow('spawnSync bash ETIMEDOUT');
		// Far under the 30 s the step would take if it outlived the timeout.
		expect(performance.now() - started).toBeLessThan(10_000);
	});

	it('kills what a step past its timeout started', async () => {
		const pid = inScratch((scratch) => {
			const file = join(scratch, 'pid');
			const step = { run: `sh -c 'echo $$ > "$PID_FILE"; exec sleep 30'; true`, env: { PID_FILE: file } };

			expect(() => runSteps([step], env, {}, 500)).toThrow('spawnSync bash ETIMEDOUT');

			return Number(readFileSync(file, 'utf8'));
		});

		await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow('ESRCH'));
	});

	it('kills what a step that passed left running', async () => {
		const pid = inScratch((scratch) => {
			const file = join(scratch, 'pid');
			// Started apart from the step's pipes, which it doesn't hold, so the step ends without it.
			// It ignores TERM, so a group kill with TERM leaves it running.
			const started = `sh -c 'trap "" TERM; echo $$ > "$PID_FILE"; exec sleep 30' > /dev/null 2>&1 &`;
			const step = { run: `${started} until [ -s "$PID_FILE" ]; do sleep 0.01; done`, env: { PID_FILE: file } };

			runSteps([step], env, {});

			return Number(readFileSync(file, 'utf8'));
		});

		await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow('ESRCH'));
	});

	it('stops at a step killed by a signal, or gives its failure when it may fail', () => {
		const step = { id: 'a', run: 'kill -9 $$' };

		expect(() => runSteps([step], env, {})).toThrow('(SIGKILL)');
		expect(runSteps([{ ...step, 'continue-on-error': true }], env, {}).context['steps.a.outcome']).toBe('failure');
	});

	it("passes its timeout to a local action's steps, and stops at it even in one that may fail", () => {
		inScratch((scratch) => {
			const uses = action(scratch, 'sleep 5');

			expect(() => runSteps([{ uses, 'continue-on-error': true }], env, {}, 100)).toThrow('spawnSync bash ETIMEDOUT');
		});
	});

	it("goes on past a failed local action that may fail, with its failing step's stdout", () => {
		inScratch((scratch) => {
			const steps = [{ id: 'a', uses: action(scratch, 'echo a; exit 1'), 'continue-on-error': true }];

			const { context, log } = runSteps(steps, env, {});

			expect({ log, outcome: context['steps.a.outcome'] }).toEqual({ log: 'a\n', outcome: 'failure' });
		});
	});

	it("gives a failed step's stderr, and throws on steps that pass or couldn't start", () => {
		expect(stderrOf(() => runSteps([{ run: 'echo a >&2; exit 1' }], env, {}))).toBe('a\n');
		expect(() => stderrOf(() => runSteps([{ run: 'true' }], env, {}))).toThrow("The steps didn't fail");
		expect(() => stderrOf(() => runSteps([{ run: 'true' }], { PATH: '/nowhere' }, {}))).toThrow('ENOENT');
	});

	it("stops at a step that couldn't start, even one that may fail", () => {
		expect(() => runSteps([{ run: 'true', 'continue-on-error': true }], { PATH: '/nowhere' }, {})).toThrow(
			'spawnSync bash ENOENT'
		);
	});
});

describe('reading workflow commands', () => {
	it('takes trimmed lines of either syntax, at any line ending, outside a stop', () => {
		const log = [
			'::warning::a',
			'plain ::stop-commands::nope',
			'  ##[warning]b\r::error::c\r\nplain ::notice::d',
			'plain ##[warning]f',
			'::stop-commands::Tok',
			'::warning::stopped',
			'::tokens::still stopped',
			'::tOK prop=1::',
			'::notice::e',
			'::stop-commands::other',
			'::warning::stopped too',
			'resumed by ##[OTHER]',
			'::notice::g',
			'::stop-commands::third',
			'##[thirds]still stopped',
			'##[third prop=1]x',
			'::notice::h'
		].join('\n');

		expect(commands(log)).toEqual([
			'::warning::a',
			'##[warning]b',
			'::error::c',
			'plain ##[warning]f',
			'::notice::e',
			'::notice::g',
			'::notice::h'
		]);
	});

	it('takes the tokens of the lines that start with a stop once trimmed, at any line ending', () => {
		expect(stopTokens('::stop-commands::a\r  ::stop-commands::b\r\nplain ::stop-commands::c\n')).toEqual(['a', 'b']);
	});
});
