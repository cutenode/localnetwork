// With VERIFY_NEXTEST_RERUN=1, a `cargo nextest run` step records its run in nextest's record store,
// and after it fails, the same step on the same key runs only the tests that failed or didn't finish
// (`--rerun`), so one hung test doesn't cost the whole suite again. Both are experimental in nextest
// 0.9.146, hence the flag. nextest keeps its records per workspace, so the failed run's id is kept in
// this worktree's git dir, not with the shared passes.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** How to run a step, and what to keep once it has run. */
export interface Plan {
	command: string;
	env: NodeJS.ProcessEnv;
	after: (passed: boolean) => void;
}

/** The plan for `command`, whose key is `key`: as it is, unless the flag is on and it's a nextest run. */
export const plan = (command: string, key: string, env: NodeJS.ProcessEnv): Plan => {
	if (env.VERIFY_NEXTEST_RERUN !== '1' || !command.startsWith('cargo nextest run ')) {
		return { command, env, after: () => undefined };
	}

	const dir = join(
		execFileSync('git', ['rev-parse', '--absolute-git-dir'], { encoding: 'utf8' }).trim(),
		'verify',
		'nextest'
	);

	const config = join(dir, 'config.toml');
	const failed = join(dir, key);
	const recording = { ...env, NEXTEST_EXPERIMENTAL_RECORD: '1' };

	// `<id> <time> ... *latest` on the newest run's line.
	const recorded = () =>
		spawnSync('cargo', ['nextest', 'store', 'list', '--user-config-file', config], {
			env: recording,
			encoding: 'utf8',
			maxBuffer: 1 << 28
		}).stdout;

	mkdirSync(dir, { recursive: true });
	// A user config of its own, since recording is a user setting.
	writeFileSync(config, '[record]\nenabled = true\n');

	const last = existsSync(failed) ? readFileSync(failed, 'utf8') : '';
	// nextest prunes old runs, and a rerun of one it no longer has fails.
	const rerun = last !== '' && recorded().includes(last) ? ` --rerun ${last}` : '';

	return {
		command: `${command} --user-config-file "${config}"${rerun}`,
		env: recording,
		after: (passed) => {
			const latest = passed ? undefined : /^\s*(\w+)\s.*\*latest/m.exec(recorded())?.[1];

			if (latest === undefined) rmSync(failed, { force: true });
			else writeFileSync(failed, latest);
		}
	};
};
