import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PROJECTS, cargoScope, changed } from './changed.ts';

const CLI = join(import.meta.dirname, 'cli.ts');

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
		expect(changed(['fake', '--base', 'main'], project('', 'exit 1'))).toEqual({
			lines: ['changed: sh -c exit 1 failed'],
			ok: false
		});
	});

	it("fails before any test runs when the checkout doesn't have the base", () => {
		expect(changed(['fake', '--base', 'nope'], project('', 'touch ran'))).toEqual({
			lines: ["patch compares with nope, which this checkout doesn't have"],
			ok: false
		});
		expect(existsSync('ran')).toBe(false);
	});

	it("gives the project the changed files, and passes without a run when they change nothing its tests measure", () => {
		const seen: string[][] = [];
		const none = { fake: { root: 'app', commands: (_base: string, _out: string, files: string[]) => (seen.push(files), []) } };

		expect(changed(['fake', '--base', 'main'], none)).toEqual({
			lines: ["changed: nothing fake's tests measure changed"],
			ok: true
		});
		expect(seen).toEqual([['app/src/a.ts']]);
	});

	it("runs each TypeScript project's CI coverage script under --changed with the thresholds off", () => {
		expect(PROJECTS.web.commands('origin/main', '/out', [])).toEqual([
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
	});

	const usage = 'usage: cli.ts changed <tools|web|localtoolbox|atstore|rust> [--base <ref>]';

	it.each([[[]], [['nope']], [['web', 'extra']]])('%j prints how to use it', (args) => {
		expect(changed(args)).toEqual({ lines: [usage], ok: false });
	});

	it('names an option it has no use for', () => {
		expect(changed(['web', '--head', 'x'])).toEqual({ lines: [expect.stringContaining("'--head'"), usage], ok: false });
	});

	it('is a command of cli.ts', () => {
		const { status, stdout } = spawnSync('node', [CLI, 'changed'], { encoding: 'utf8' });

		expect({ status, stdout }).toEqual({ status: 1, stdout: `${usage}\n` });
	});
});

// From the root, with ci.yml's locallibrary filter and the workspace's own cargo metadata.
describe("rust's coverage build", () => {
	const rust = (...files: string[]) => PROJECTS.rust.commands('origin/main', '/out', files);

	it('builds and reports on one crate alone when the branch changes only it', () => {
		expect(rust('apps/locallibrary/src/main.rs')).toEqual([
			['cargo', 'llvm-cov', 'nextest', '-p', 'locallibrary', '--locked', '--no-report'],
			['cargo', 'coverage-report', '-p', 'locallibrary', '--lcov', '--output-path', '/out/lcov.info']
		]);
	});

	it('takes in the crates that depend on the changed one, whose tests CI counts too', () => {
		const [build] = rust('crates/loclib-memcmp/src/lib.rs');

		expect(build).toEqual(['cargo', 'llvm-cov', 'nextest', '-p', 'locallibrary', '-p', 'loclib-memcmp', '--locked', '--no-report']);
	});

	it('runs no coverage for a change the filter leaves out: TypeScript, the tools, Markdown', () => {
		expect(rust('apps/web/src/routes/+page.svelte', 'tools/coverage/changed.ts', 'apps/locallibrary/bombadil/src/x.ts', 'crates/loclib-memcmp/README.md')).toEqual([]);
	});

	it.each([['Cargo.lock'], ['Cargo.toml'], ['.cargo/config.toml']])('runs the whole workspace for %s, as before', (file) => {
		expect(rust('apps/locallibrary/src/main.rs', file)).toEqual([
			['cargo', 'llvm-cov', 'nextest', '--workspace', '--locked', '--no-report'],
			['cargo', 'coverage-report', '--workspace', '--lcov', '--output-path', '/out/lcov.info']
		]);
	});
});

describe('cargoScope', () => {
	const workspace = [
		{ name: 'base', dir: 'crates/base', uses: [] },
		{ name: 'middle', dir: 'crates/middle', uses: ['crates/base'] },
		{ name: 'app', dir: 'apps/app', uses: ['crates/middle'] },
		{ name: 'other', dir: 'crates/other', uses: [] },
		// A name that starts with another crate's folder isn't in it.
		{ name: 'base-extra', dir: 'crates/base-extra', uses: [] }
	];

	it('picks a changed crate and every crate that depends on it, directly or not, each once', () => {
		expect(cargoScope(['crates/base/src/lib.rs', 'crates/middle/src/lib.rs'], workspace)).toEqual([
			'-p',
			'app',
			'-p',
			'base',
			'-p',
			'middle'
		]);
	});

	it('picks a crate no other uses alone', () => {
		expect(cargoScope(['crates/base-extra/src/lib.rs'], workspace)).toEqual(['-p', 'base-extra']);
	});

	it('runs the whole workspace for a file in no crate', () => {
		expect(cargoScope(['crates/other/src/lib.rs', 'fuzz/fuzz_targets/a.rs'], workspace)).toEqual(['--workspace']);
	});
});

// CI runs totals, report and patch in jobs that install no node_modules.
it("runs cli.ts's other commands without node_modules, as only changed needs them", () => {
	const dir = mkdtempSync(join(tmpdir(), 'coverage-cli-'));
	const tools = dirname(import.meta.dirname);
	const files = ['outcome.ts', 'ci-filters.ts', 'coverage/cli.ts', 'coverage/coverage.ts', 'coverage/patch.ts', 'coverage/changed.ts'];

	try {
		writeFileSync(join(dir, 'package.json'), '{ "type": "module" }');

		for (const file of files) cpSync(join(tools, file), join(dir, 'tools', file));

		const { status, stdout, stderr } = spawnSync('node', ['tools/coverage/cli.ts', 'report'], { cwd: dir, encoding: 'utf8' });

		expect({ status, stdout, stderr }).toEqual({
			status: 1,
			stdout: 'usage: cli.ts report|ratchet|totals <coverage.json>\n',
			stderr: ''
		});
	} finally {
		rmSync(dir, { recursive: true });
	}
});
