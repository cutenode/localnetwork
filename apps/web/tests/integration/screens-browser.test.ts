import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { expect, it, onTestFinished, vi } from 'vitest';
import { PINNED } from '../../.storybook/screens-browser.ts';

const SETUP = fileURLToPath(new URL('../../.storybook/screens-browser.setup.ts', import.meta.url));

// The setup starts a browser only where it pins one itself: an x64 machine with Docker and no SCREENS_BROWSER
// given (LOC-1719). Elsewhere these run in CI.
const starts = PINNED && !process.env.SCREENS_BROWSER;

/** The containers `pid` started. */
const containers = (pid: number) =>
	execFileSync('docker', ['ps', '--all', '--quiet', '--filter', `label=localnetwork.screens-browser.owner=${pid}`], {
		encoding: 'utf8'
	}).trim();

/** A process that starts the stories' browser as a story run's global setup does, and stops it when told to. */
const run = async () => {
	const script = `
		const { default: setup } = await import(${JSON.stringify(SETUP)});
		const stop = await setup({});
		console.log('started');
		process.stdin.once('data', async () => {
			await stop();
			console.log('stopped');
		});
	`;

	const child = spawn(process.execPath, ['--input-type=module', '--eval', script], {
		// A key of its own, so it doesn't take a story run's browser in this checkout for its own.
		env: { ...process.env, SCREENS_BROWSER_CHECKOUT: 'screens-browser.test' },
		// Its errors come here rather than to this test's own output: a process holding that open kept Vitest from
		// ending after the test failed.
		stdio: ['pipe', 'pipe', 'pipe']
	});

	let errors = '';

	child.stderr.on('data', (chunk: Buffer) => (errors += chunk.toString()));
	// A failed test leaves nothing behind either.
	onTestFinished(() => {
		child.kill('SIGKILL');

		const left = containers(child.pid ?? 0);

		if (left) execFileSync('docker', ['rm', '--force', ...left.split('\n')]);
	});

	const started = await Promise.race([
		once(child.stdout, 'data').then(([line]: Buffer[]) => line?.toString()),
		once(child, 'exit').then(() => '')
	]);

	expect(started, errors).toContain('started');

	return child;
};

it.runIf(starts)('stops the browser at the end of the run', async () => {
	const child = await run();
	const pid = child.pid ?? 0;

	expect(containers(pid)).not.toBe('');

	child.stdin.write('\n');
	await once(child.stdout, 'data');

	expect(containers(pid)).toBe('');
});

// A run killed before its teardown left the browser running for an hour (LOC-1706).
it.runIf(starts)('stops the browser when the run is killed', async () => {
	const child = await run();
	const pid = child.pid ?? 0;

	child.kill('SIGKILL');

	await vi.waitFor(() => expect(containers(pid)).toBe(''), { timeout: 30_000, interval: 500 });
});
