import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PROJECTS, changed } from './changed.ts';
import { run } from './coverage.ts';

describe('changed', () => {
	const start = process.cwd();
	let dir: string;

	const git = (...args: string[]) =>
		execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args]);

	// A project whose test run writes `lcov` as its report, after `before`, and keeps the folder it wrote to.
	const project = (lcov: string, before = 'true') => ({
		fake: {
			root: 'app',
			commands: (base: string, out: string): [string, ...string[]][] => [
				['sh', '-c', before],
				['sh', '-c', `echo "$1" > ${dir}/base; echo "$2" > ${dir}/out; printf '${lcov}' > "$2/lcov.info"`, 'sh', base, out]
			]
		}
	});

	beforeEach(() => {
		// Real, as the working directory is: macOS's temporary folder is behind a link.
		dir = realpathSync(mkdtempSync(join(tmpdir(), 'changed-')));
		process.chdir(dir);
		git('init', '-q', '-b', 'main');
		mkdirSync('tools/coverage', { recursive: true });
		mkdirSync('app/src', { recursive: true });
		writeFileSync('tools/coverage/patch.json', JSON.stringify({ lines_percent: 100, exclude: [] }));
		writeFileSync('app/src/a.ts', 'a\n');
		git('add', '.');
		git('commit', '-q', '-m', 'base');
		writeFileSync('app/src/a.ts', 'a\nb\n');
	});
	afterEach(() => {
		process.chdir(start);
		rmSync(dir, { recursive: true });
	});

	it("holds the changed lines of the project's report to patch.json, and removes the report after", () => {
		const outcome = changed(['fake', '--base', 'main'], project('SF:src/a.ts\\nDA:2,0\\nend_of_record\\n'));

		expect(outcome.ok).toBe(false);
		expect(outcome.lines).toContain('- app/src/a&#46;ts (0.0%): Missing lines 2');
		expect(readFileSync('base', 'utf8')).toBe(git('rev-parse', 'main').toString());
		expect(existsSync(readFileSync('out', 'utf8').trim())).toBe(false);
	});

	it('runs the tests for what the branch changed since it left a main that has moved on, not for what main changed', () => {
		const left = git('rev-parse', 'main').toString();
		git('switch', '-q', '-c', 'branch');
		git('switch', '-q', 'main');
		writeFileSync('app/src/main.ts', 'm\n');
		git('add', 'app/src/main.ts');
		git('commit', '-q', '-m', 'main moves on');
		git('switch', '-q', 'branch');

		changed(['fake', '--base', 'main'], project('SF:src/a.ts\\nDA:2,1\\nend_of_record\\n'));

		expect(readFileSync('base', 'utf8')).toBe(left);
	});

	it('passes when the tests reach every changed line', () => {
		expect(changed(['fake', '--base', 'main'], project('SF:src/a.ts\\nDA:2,1\\nend_of_record\\n')).ok).toBe(true);
	});

	it('fails, naming the command, when the tests fail', () => {
		expect(changed(['fake'], project('', 'exit 1'))).toEqual({ lines: ['changed: sh -c exit 1 failed'], ok: false });
	});

	it("runs each TypeScript project's CI coverage script under --changed with the thresholds off, and Rust's coverage build", () => {
		expect(PROJECTS.web.commands('origin/main', '/out')).toEqual([
			[
				'pnpm',
				'--dir',
				'apps/web',
				'run',
				'test:coverage',
				'--changed',
				'origin/main',
				'--coverage.thresholds=false',
				'--coverage.reporter=lcov',
				'--coverage.reportsDirectory=/out'
			]
		]);
		expect(PROJECTS.rust.commands('origin/main', '/out')).toEqual([
			['cargo', 'llvm-cov', 'nextest', '--workspace', '--locked', '--no-report'],
			['cargo', 'coverage-report', '--lcov', '--output-path', '/out/lcov.info']
		]);
	});

	const usage = 'usage: cli.ts changed <tools|web|localtoolbox|atstore|rust> [--base <ref>]';

	it.each([[[]], [['nope']], [['web', 'extra']]])('%j prints how to use it', (args) => {
		expect(changed(args)).toEqual({ lines: [usage], ok: false });
	});

	it('names an option it has no use for', () => {
		expect(changed(['web', '--head', 'x'])).toEqual({ lines: [expect.stringContaining("'--head'"), usage], ok: false });
	});

	it('is a command of cli.ts', () => {
		expect(run(['changed'])).toEqual({ lines: [usage], ok: false });
	});
});
