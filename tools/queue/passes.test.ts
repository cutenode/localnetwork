import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type Group, groupPassed, LEAVES, type LeafName, passKey, run } from './passes.ts';

const ci = readFileSync('.github/workflows/ci.yml', 'utf8');

// The workflow each leaf job runs in, which its key covers too.
const WORKFLOWS: Record<LeafName, string> = {
	workflow_lint: 'workflow-lint.yml',
	mix_report: 'mix-report.yml',
	repo_checks_bombadil: 'repo-checks.yml',
	repo_checks_knip: 'repo-checks.yml',
	locallibrary_lint: 'locallibrary-ci.yml',
	locallibrary_clippy_windows: 'locallibrary-ci.yml',
	locallibrary_msrv: 'locallibrary-ci.yml',
	locallibrary_hegel: 'locallibrary-ci.yml',
	locallibrary_tests: 'locallibrary-ci.yml'
};

// SAFETY: LEAVES' own keys.
const NAMES = Object.keys(LEAVES) as LeafName[];

describe('a pass key', () => {
	const start = process.cwd();
	let dir: string;

	const git = (...args: string[]) =>
		execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
			encoding: 'utf8'
		}).trim();

	const write = (path: string, text: string) => {
		mkdirSync(dirname(path), { recursive: true });
		writeFileSync(path, text);
	};

	const commit = (message: string) => {
		git('add', '.');
		git('commit', '-q', '--allow-empty', '-m', message);

		return git('rev-parse', 'HEAD');
	};

	// A repository with this one's ci.yml, so the keys read the real filters, and a commit under the
	// first with the same files, the base the Rust tests' key reads.
	beforeEach(() => {
		dir = mkdtempSync(join(tmpdir(), 'passes-'));
		process.chdir(dir);
		git('init', '-q');
		write('.github/workflows/ci.yml', ci);
		write('crates/loclib-audio/src/lib.rs', 'fn a() {}');
		commit('base');
		commit('first');
	});
	afterEach(() => {
		process.chdir(start);
		rmSync(dir, { recursive: true });
	});

	const keyAfter = (name: LeafName, path: string, text = 'changed') => {
		write(path, path.endsWith('/ci.yml') ? `${ci}\n# changed\n` : text);

		return passKey(commit(path), name, 'runner');
	};

	it.each(NAMES)('of %s is the same for an empty commit, as a Budget-Raise commit of its own is', (name) => {
		const before = passKey('HEAD', name, 'runner');

		git('commit', '-q', '--allow-empty', '-m', 'chore: raise', '--trailer', 'Budget-Raise: cli/check +5: why');

		expect(passKey('HEAD', name, 'runner')).toBe(before);
		expect(before).toMatch(new RegExp(`^passed-${name}-[0-9a-f]{64}$`));
	});

	it.each<[LeafName, string, string]>([
		['workflow_lint', '.github/zizmor.yml', 'crates/loclib-audio/src/lib.rs'],
		['mix_report', 'apps/web/src/lib/mix/report.ts', 'apps/localtoolbox/src/background.ts'],
		// What src/lib/mix imports, the server project's config and its globalSetup, and the script's package.
		['mix_report', 'apps/web/src/lib/dj.ts', 'apps/web/README.md'],
		['mix_report', 'apps/web/vite.config.ts', 'apps/web/tests/e2e/app.e2e.ts'],
		['mix_report', 'apps/web/src/lib/server/testing/pglite.setup.ts', 'apps/web/docs/notes.md'],
		['mix_report', 'apps/web/package.json', 'apps/web/lighthouse/pages.json'],
		['repo_checks_bombadil', 'apps/locallibrary/bombadil/lib.mjs', 'crates/loclib-audio/src/lib.rs'],
		['repo_checks_knip', 'tools/queue/windows.ts', 'docs/notes.md'],
		['locallibrary_lint', 'crates/loclib-audio/README.md', 'apps/web/src/app.ts'],
		['locallibrary_clippy_windows', 'crates/loclib-audio/src/lib.rs', 'apps/web/src/app.ts'],
		// A crate's README is its crate docs, which clippy lints.
		['locallibrary_clippy_windows', 'crates/loclib-audio/README.md', 'apps/locallibrary/docs/drives.md'],
		['locallibrary_msrv', 'Cargo.lock', 'apps/web/src/app.ts'],
		['locallibrary_msrv', 'crates/loclib-audio/README.md', 'apps/locallibrary/docs/drives.md'],
		['locallibrary_hegel', 'crates/loclib-audio/src/lib.rs', 'apps/web/src/app.ts'],
		// The floors' check, and the Markdown the tests read.
		['locallibrary_hegel', 'tools/coverage/coverage.ts', 'tools/coverage/coverage.test.ts'],
		['locallibrary_hegel', 'apps/locallibrary/docs/player.md', 'apps/locallibrary/docs/drives.md'],
		// The budget tooling and the budgets #977 changed, which only the budgets job reads.
		['locallibrary_hegel', 'crates/loclib-audio/src/lib.rs', 'tools/budgets/budgets.ts'],
		['locallibrary_tests', 'crates/loclib-audio/src/lib.rs', 'tools/budgets/budgets.ts'],
		['locallibrary_tests', 'tools/coverage/patch.json', 'benchmarks/budgets/cli.json'],
		['locallibrary_tests', 'apps/locallibrary/docs/player.md', 'apps/locallibrary/docs/drives.md']
	])('of %s changes for %s, which it reads, and not for %s', (name, read, unread) => {
		const before = passKey('HEAD', name, 'runner');
		const after = keyAfter(name, unread);

		expect(after).toBe(before);
		expect(keyAfter(name, read)).not.toBe(before);
	});

	it.each(
		NAMES.flatMap((name) =>
			[
				'.github/workflows/ci.yml',
				`.github/workflows/${WORKFLOWS[name]}`,
				'.github/actions/passed/action.yml',
				'.node-version',
				'rust-toolchain.toml',
				'pnpm-lock.yaml',
				'tools/queue/passes.ts',
				'tools/budgets/key.ts'
			].map((path): [LeafName, string] => [name, path])
		)
	)('of %s changes for %s, which its tools and wiring come from', (name, path) => {
		const before = passKey('HEAD', name, 'runner');

		expect(keyAfter(name, path)).not.toBe(before);
	});

	it("changes when a file's mode does", () => {
		write('crates/loclib-audio/build.sh', 'echo');
		const before = passKey(commit('script'), 'locallibrary_msrv', 'runner');

		chmodSync('crates/loclib-audio/build.sh', 0o755);

		expect(passKey(commit('mode'), 'locallibrary_msrv', 'runner')).not.toBe(before);
	});

	it('changes with the runner, and is named for the job', () => {
		const key = passKey('HEAD', 'locallibrary_msrv', 'image ubuntu24 1');

		expect(passKey('HEAD', 'locallibrary_msrv', 'image ubuntu24 2')).not.toBe(key);
		expect(passKey('HEAD', 'locallibrary_clippy_windows', 'image ubuntu24 1')).toBe(
			key.replace('passed-locallibrary_msrv-', 'passed-locallibrary_clippy_windows-')
		);
	});

	it("is printed for every leaf job, with the runner's image", () => {
		writeFileSync('runner.txt', 'image ubuntu24 1\n');

		expect(run(['passes', 'HEAD', 'runner.txt'])).toEqual({
			lines: [
				`passes=${JSON.stringify({
					image: 'image ubuntu24 1',
					...Object.fromEntries(NAMES.map((name) => [name, passKey('HEAD', name, 'image ubuntu24 1')]))
				})}`
			],
			ok: true
		});
	});

	it.each([[[]], [['passes', 'HEAD']], [['key', 'HEAD', 'runner.txt']]])('%j prints how to use it', (args) => {
		expect(run(args)).toEqual({ lines: ['usage: cli.ts passes <commit> <runner-file>'], ok: false });
	});

	describe("of locallibrary_tests, whose patch coverage diffs against the merge commit's base", () => {
		/** A commit on `parent` with `path` written. */
		const on = (parent: string, path: string, text: string) => {
			git('checkout', '-q', parent);
			write(path, text);

			return commit(path);
		};

		/** A merge commit with `files`' files on `base`, as a pull request's merge ref is. */
		const merge = (base: string, files: string) =>
			git('commit-tree', `${files}^{tree}`, '-p', base, '-p', files, '-m', 'merge');

		const key = (merged: string) => passKey(merged, 'locallibrary_tests', 'runner');

		it.each([
			['the Rust code', 'crates/loclib-audio/src/lib.rs', true],
			['the coverage tools', 'tools/coverage/patch.ts', true],
			['the budget tooling', 'tools/budgets/budgets.ts', false],
			["a budget's allowances", 'benchmarks/budgets/cli.json', false]
		])('with the same files, changes when the base changes %s (%s): %s', (_, path, changes) => {
			const base = git('rev-parse', 'HEAD');
			const pull = on(base, 'crates/loclib-audio/src/scratch.rs', 'fn s() {}');
			const before = key(merge(base, pull));

			const after = key(merge(on(base, path, 'changed'), pull));

			expect(after !== before).toBe(changes);
		});
	});
});

describe("a merge queue group's pass", () => {
	const REPO = 'cutenode/localnetwork';
	const KEY = 'passed-locallibrary_hegel-abc';
	const GROUP: Group = { repo: REPO, headRef: 'refs/heads/gh-readonly-queue/main/pr-982-38cab9dc5f53fd7c' };
	const PULL = 'pulls/982';
	const CACHES = `actions/caches?key=${KEY}&ref=refs%2Fpull%2F982%2Fmerge`;

	/** GitHub with #982 from this repository, which saved `caches`. */
	const github =
		(caches: { key: string; ref: string }[], head: string | null = REPO) =>
		(path: string) => {
			if (path === PULL) return JSON.stringify({ head: { repo: head === null ? null : { full_name: head } } });

			if (path === CACHES) return JSON.stringify({ actions_caches: caches });

			throw new Error(`HTTP 404: ${path}`);
		};

	it('is the one its pull request saved under the same key', () => {
		expect(groupPassed(KEY, GROUP, github([{ key: KEY, ref: 'refs/pull/982/merge' }]))).toEqual({
			passed: true,
			ref: 'refs/pull/982/merge'
		});
	});

	it.each([
		['nothing saved', github([]), '#982 saved no pass under passed-locallibrary_hegel-abc'],
		[
			'a longer key, which the prefix match finds',
			github([{ key: `${KEY}d`, ref: 'refs/pull/982/merge' }]),
			'#982 saved no pass under passed-locallibrary_hegel-abc'
		],
		[
			"another pull request's",
			github([{ key: KEY, ref: 'refs/pull/9/merge' }]),
			'#982 saved no pass under passed-locallibrary_hegel-abc'
		],
		['a fork', github([{ key: KEY, ref: 'refs/pull/982/merge' }], 'someone/localnetwork'), '#982 is from a fork'],
		['a deleted fork', github([{ key: KEY, ref: 'refs/pull/982/merge' }], null), '#982 is from a fork'],
		[
			'GitHub failing',
			() => {
				throw new Error('HTTP 502');
			},
			'asking GitHub failed: Error: HTTP 502'
		]
	])("isn't found with %s", (_, get, why) => {
		expect(groupPassed(KEY, GROUP, get)).toEqual({ passed: false, why });
	});

	it("isn't found for a branch that names no pull request", () => {
		expect(groupPassed(KEY, { repo: REPO, headRef: 'refs/heads/main' }, github([]))).toEqual({
			passed: false,
			why: 'refs/heads/main names no pull request'
		});
	});
});
