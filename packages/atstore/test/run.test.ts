import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { run, start } from '../src/run.ts';

/** Whether a process with this pid is still running. */
const alive = (pid: number) => {
	try {
		process.kill(pid, 0);

		return true;
	} catch {
		return false;
	}
};

describe('run', () => {
	it('runs a command to its end, with the environment it is given', async () => {
		const dir = mkdtempSync(join(tmpdir(), 'atstore-run-'));
		await run('sh', ['-c', 'echo "$WORD" > said'], { cwd: dir, env: { WORD: 'hello' } });
		expect(readFileSync(join(dir, 'said'), 'utf8')).toBe('hello\n');
	});

	it('fails when the command does', async () => {
		await expect(run('sh', ['-c', 'exit 3'])).rejects.toThrow('sh -c exit 3 exited with 3');
	});

	it('ends the command, and what it started, when interrupted', async () => {
		const dir = mkdtempSync(join(tmpdir(), 'atstore-run-'));
		const interrupt = new AbortController();
		const running = run('sh', ['-c', 'sleep 60 & echo $! > child; wait'], { cwd: dir, signal: interrupt.signal });

		await expect.poll(() => existsSync(join(dir, 'child')) && readFileSync(join(dir, 'child'), 'utf8')).toBeTruthy();
		const child = Number(readFileSync(join(dir, 'child'), 'utf8'));
		interrupt.abort();

		await expect(running).rejects.toThrow('exited with SIGTERM');
		await expect.poll(() => alive(child)).toBe(false);
	});

	it('runs nothing once interrupted', async () => {
		const dir = mkdtempSync(join(tmpdir(), 'atstore-run-'));

		await expect(run('touch', ['ran'], { cwd: dir, signal: AbortSignal.abort() })).rejects.toThrow(/aborted/);
		expect(existsSync(join(dir, 'ran'))).toBe(false);
	});
});

describe('start', () => {
	it('is ready once a line matches, and stops what the command started', async () => {
		const dir = mkdtempSync(join(tmpdir(), 'atstore-start-'));

		// A server stand-in that starts a child of its own, as dev-network.ts starts the app.
		const running = await start(
			'sh',
			['-c', 'sleep 60 & echo $! > child; echo booting; echo >&2 "Listening on 1"; wait'],
			{
				cwd: dir,
				ready: /^Listening on/
			}
		);

		const child = Number(readFileSync(join(dir, 'child'), 'utf8'));
		expect(alive(child)).toBe(true);

		await running.stop();
		await expect.poll(() => alive(child)).toBe(false);
		await running.stop();
	});

	it('fails with the output when the command ends before it is ready', async () => {
		await expect(start('sh', ['-c', 'echo "no port"; exit 1'], { ready: /Listening/ })).rejects.toThrow(
			/exited with 1 before it was ready:\nno port/
		);
	});

	it('fails with the output that arrives after the command exits', async () => {
		// The command exits at once, and what it started writes to stderr only once Node has reaped the
		// command (kill -0 stops finding it), so the line always lands after the command's exit event.
		// The writer ignores, from before it starts, the SIGTERM its group gets on that exit, as a last write
		// still in flight would.
		const script =
			'trap "" TERM; sh=$$; (while kill -0 $sh 2>/dev/null; do sleep 0.01; done; echo >&2 "no port") & exit 1';

		await expect(start('sh', ['-c', script], { ready: /Listening/ })).rejects.toThrow(
			/exited with 1 before it was ready:\nno port$/
		);
	});

	it('fails at once, and ends what it started, when the command exits before it is ready', async () => {
		const dir = mkdtempSync(join(tmpdir(), 'atstore-start-'));

		// The background sleep holds the output open, so waiting for it would run into the timeout.
		const script = 'sleep 60 & echo $! > child; echo "no port"; exit 1';

		await expect(start('sh', ['-c', script], { cwd: dir, ready: /Listening/, timeout: 10_000 })).rejects.toThrow(
			/exited with 1 before it was ready:\nno port$/
		);
		const child = Number(readFileSync(join(dir, 'child'), 'utf8'));
		await expect.poll(() => alive(child)).toBe(false);
	});

	it('fails with only the last 20 lines of a long output', async () => {
		const failure = start('sh', ['-c', 'for i in $(seq 1 25); do echo "line $i"; done; exit 1'], {
			ready: /Listening/
		});

		await expect(failure).rejects.toThrow(/before it was ready:\nline 6\n[\s\S]*\nline 25$/);
		await expect(failure).rejects.not.toThrow(/line 5\n/);
	});

	it('stops what the command started when interrupted, ready or not', async () => {
		const dir = mkdtempSync(join(tmpdir(), 'atstore-start-'));
		const interrupt = new AbortController();
		const script = 'sleep 60 & echo $! > child; echo "Listening on 1"; wait';
		const running = await start('sh', ['-c', script], { cwd: dir, ready: /^Listening/, signal: interrupt.signal });
		const child = Number(readFileSync(join(dir, 'child'), 'utf8'));

		interrupt.abort();
		await expect.poll(() => alive(child)).toBe(false);
		await running.stop();

		const waiting = new AbortController();
		const starting = start('sh', ['-c', 'sleep 60'], { ready: /Listening/, signal: waiting.signal });
		waiting.abort();
		await expect(starting).rejects.toThrow('sh exited with SIGTERM before it was ready');
	});

	it('stops a command that has ended but not been reaped yet', async () => {
		const dir = mkdtempSync(join(tmpdir(), 'atstore-start-'));
		const script = 'echo $$ > pid; echo "Listening on 1"; until [ -e go ]; do sleep 0.01; done';
		const running = await start('sh', ['-c', script], { cwd: dir, ready: /^Listening/ });
		const pid = readFileSync(join(dir, 'pid'), 'utf8').trim();

		// Waiting here without yielding keeps Node from reaping the command, which leaves it a zombie
		// that stop still takes for running.
		writeFileSync(join(dir, 'go'), '');
		const deadline = Date.now() + 10_000;

		while (!execFileSync('ps', ['-o', 'stat=', '-p', pid], { encoding: 'utf8' }).startsWith('Z')) {
			if (Date.now() > deadline) throw new Error(`sh (${pid}) didn't end within 10s of being told to`);
		}

		// macOS refuses to signal a group that holds nothing but a zombie (EPERM), while Linux signals
		// it. Refusing as macOS does after the real signal makes this fail without the fix everywhere.
		const signal = process.kill.bind(process);

		const kill = vi.spyOn(process, 'kill').mockImplementationOnce((target, name) => {
			signal(target, name);

			throw Object.assign(new Error('kill EPERM'), { code: 'EPERM' });
		});

		onTestFinished(() => kill.mockRestore());
		await expect(running.stop()).resolves.toBeUndefined();
	});

	it('fails to stop when the signal fails for any other reason', async () => {
		const running = await start('sh', ['-c', 'echo "Listening on 1"; sleep 60'], { ready: /^Listening/ });

		const kill = vi.spyOn(process, 'kill').mockImplementationOnce(() => {
			throw Object.assign(new Error('kill ESRCH'), { code: 'ESRCH' });
		});

		onTestFinished(async () => {
			kill.mockRestore();
			await running.stop();
		});

		await expect(running.stop()).rejects.toThrow('kill ESRCH');
	});

	it('gives up, and stops it, when nothing matches in time', async () => {
		await expect(start('sh', ['-c', 'echo waiting; sleep 60'], { ready: /Listening/, timeout: 300 })).rejects.toThrow(
			/wasn't ready in 0.3s:\nwaiting/
		);
	});
});
