import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const CONFIG = pathToFileURL(resolve(import.meta.dirname, '../vitest.config.ts')).href;

// git with nothing but PATH, so it acts on `cwd`'s repo whatever repo a git hook names, and none of this machine's
// config gets in.
const gitIn = (cwd: string, ...args: string[]) =>
	execFileSync('git', args, { cwd, env: { PATH: process.env.PATH }, encoding: 'utf8' });

let hooked: string;

let scratch: string;

// The hooked repo's config, its index and its HEAD commit.
const state = () => [
	readFileSync(join(hooked, '.git/config'), 'utf8'),
	gitIn(hooked, 'ls-files', '--stage'),
	gitIn(hooked, 'rev-parse', 'HEAD')
];

beforeEach(() => {
	hooked = mkdtempSync(join(tmpdir(), 'vitest-config-hooked-'));
	scratch = mkdtempSync(join(tmpdir(), 'vitest-config-scratch-'));
	writeFileSync(join(hooked, 'README.md'), 'hooked');
	gitIn(hooked, 'init', '--quiet', '--initial-branch', 'main');
	gitIn(hooked, 'add', '--all');
	gitIn(hooked, '-c', 'user.name=Hooked', '-c', 'user.email=hooked@example.com', 'commit', '--quiet', '-m', 'hooked');
});

afterEach(() => {
	rmSync(hooked, { recursive: true });
	rmSync(scratch, { recursive: true });
});

describe('the tools tests config', () => {
	// From a linked worktree, git hands a hook GIT_DIR for the repo it runs in, and lefthook passes it on.
	it('keeps a scratch repo made under a git hook out of the repo the hook names', () => {
		const before = state();

		// The scratch repo set up as these tests do, in a process that loaded the config under a hook's environment.
		execFileSync(
			process.execPath,
			[
				'--input-type=module',
				'--eval',
				`await import(${JSON.stringify(CONFIG)});
				const { execFileSync } = await import('node:child_process');
				for (const args of [['init', '--quiet'], ['config', 'user.name', 'Test'], ['add', '--all']])
					execFileSync('git', args, { cwd: ${JSON.stringify(scratch)} });`
			],
			{ env: { ...process.env, GIT_DIR: join(hooked, '.git'), GIT_INDEX_FILE: join(hooked, '.git/index') } }
		);

		expect(state(), "the hook's repo changed").toEqual(before);
		expect(gitIn(scratch, 'config', 'user.name')).toBe('Test\n');
	});
});
