// Tests for the repository's own tooling in tools/, run from the root with `pnpm test:tools`.
import { coverageConfigDefaults, defineConfig } from 'vitest/config';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

// Git hands a hook GIT_DIR (from a linked worktree), GIT_INDEX_FILE (pre-commit) and its other repo-local variables,
// which outrank `cwd`: run under one, every git these tests start in a scratch repo, and the hook code they call in
// process (tools/regen), would act on the hook's repo instead. The workers inherit this process's environment, so this
// keeps them from every test.
for (const name of execFileSync('git', ['rev-parse', '--local-env-vars'], { encoding: 'utf8' }).split('\n'))
	Reflect.deleteProperty(process.env, name);

export default defineConfig({
	test: {
		// Its own module cache, so this run and the apps' runs don't share the workspace root's.
		fsModuleCachePath: resolve(import.meta.dirname, 'node_modules/.vitest-tools-cache'),
		include: ['tools/**/*.test.ts'],
		// Many of these tests start git and other tools in scratch repositories, and more workers than
		// this only contend. Five runs each of `pnpm test:tools` on a 15-core Mac took 22.6 to 29.8 s at
		// 2 workers, 15.6 to 19.4 s at 4, and 22.0 to 38.6 s at 6 with one timeout, as the default
		// count had too (LOC-1177).
		maxWorkers: 4,
		// A commit in a scratch repository starts `git maintenance run --auto` in the background, two more
		// processes that can still be writing to .git while a test copies or removes it.
		env: { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'maintenance.auto', GIT_CONFIG_VALUE_0: 'false' },
		coverage: {
			provider: 'v8',
			reporter: ['text', 'json-summary', 'lcov'],
			// An app's files a tool imports (tools/clips reads the web app's clip encoding) are measured by that app's own run.
			exclude: [...coverageConfigDefaults.exclude, 'apps/**'],
			thresholds: {
				'!tools/oxlint/**': { perFile: true, statements: 100, branches: 100, functions: 100, lines: 100 },
				// The vendored anti-slop rules unwrap parentheses Oxlint's parser never keeps and guard AST
				// shapes it never produces, so their tests can't reach every line. A glob can't loosen the
				// top-level thresholds, which cover every file, so both sets are globs. Held just under the
				// plugin's current coverage.
				'tools/oxlint/**': { statements: 91, branches: 88, functions: 99, lines: 96 }
			}
		}
	}
});
