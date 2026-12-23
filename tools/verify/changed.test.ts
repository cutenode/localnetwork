import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { changedFiles, picks, unchanged, verifyChanged } from './changed.ts';
import { copied, repo as checkout } from './fakes.ts';
import { DRIFT, EVERY_CHANGE, steps } from './scripts.ts';

const dir = mkdtempSync(join(tmpdir(), 'verify-changed-'));

afterAll(() => rmSync(dir, { recursive: true, force: true }));

// A scratch folder for the passes, so each run starts from none.
process.env.VERIFY_PASSES = join(dir, 'passes');

const commands = (files: string[]) => picks(files).map(({ command }) => command);

// The root verify's own steps, as steps.json lists them.
const root = (steps.get('verify') ?? []).filter((step) => !step.startsWith('pnpm -r '));

// What CI checks of every pull request, after the repo checks.
const COMMITLINT = 'pnpm exec commitlint --from origin/main --to HEAD --verbose';

const everyChange = ['pnpm verify:repo', DRIFT, COMMITLINT];

// A project's patch coverage check.
const patch = (project: string) => `node tools/coverage/cli.ts changed ${project} --base origin/main`;

describe('picks', () => {
	it("picks the website's checks for a change to it, the root's own, and the checks CI runs on every change", () => {
		expect(picks(['apps/web/src/lib/x.ts'])).toEqual([
			{ command: 'pnpm -C apps/web verify', file: 'apps/web/src/lib/x.ts' },
			...[...root, patch('web'), patch('tools'), ...everyChange].map((command) => ({
				command,
				file: 'apps/web/src/lib/x.ts'
			}))
		]);
	});

	it("leaves web's patch coverage out for the website's own docs, which only its verify reads", () => {
		expect(commands(['apps/web/README.md'])).toContain('pnpm -C apps/web verify');
		expect(commands(['apps/web/README.md'])).not.toContain(patch('web'));
	});

	it("picks npm-advisories.yml's checks for a change to the lockfile", () => {
		expect(commands(['pnpm-lock.yaml'])).toEqual(expect.arrayContaining(['pnpm audit --prod', 'pnpm dedupe --check']));
		expect(commands(['apps/web/src/lib/x.ts'])).not.toContain('pnpm audit --prod');
	});

	it("runs the root verify's own steps, not its `pnpm -r`, for what the repo checks' filter takes", () => {
		expect(root).toContain('pnpm lint:tools');
		expect(commands(['tools/verify/run.ts'])).toEqual(expect.arrayContaining(root));
		expect(commands(['tools/verify/run.ts'])).not.toContain('pnpm -r --no-bail verify');
	});

	it('picks verify:rust for a change to a crate', () => {
		expect(commands(['crates/loclib-model/src/lib.rs'])).toEqual([
			...root,
			'pnpm verify:rust',
			patch('tools'),
			patch('rust'),
			...everyChange
		]);
	});

	it("picks verify:rust for the Markdown and config its jobs read: a crate's README, the docs its tests read, dist's config", () => {
		expect(commands(['crates/loclib-model/README.md'])).toEqual(['pnpm verify:rust', ...everyChange]);
		expect(commands(['apps/locallibrary/docs/plugins.md'])).toContain('pnpm verify:rust');
		expect(commands(['dist-workspace.toml'])).toEqual([...root, 'pnpm verify:rust', patch('tools'), ...everyChange]);
	});

	it('picks only the checks of every change for Markdown no tool reads', () => {
		expect(commands(['docs/notes.md'])).toEqual(everyChange);
	});

	it('names the first file that picked each script', () => {
		expect(picks(['docs/a.md', 'packages/atstore/src/x.ts', 'packages/atstore/src/y.ts'])).toEqual([
			{ command: 'pnpm -C packages/atstore verify', file: 'packages/atstore/src/x.ts' },
			...[...root, patch('atstore'), patch('tools')].map((command) => ({ command, file: 'packages/atstore/src/x.ts' })),
			...everyChange.map((command) => ({ command, file: 'docs/a.md' }))
		]);
	});
});

// lefthook.yml's pre-push skips web's tests with these, so a push of docs no test reads starts no vitest (LOC-1717).
describe('unchanged', () => {
	const webTests = ['web_integration', 'web_docs'];
	const skips = (files: string[], filters = webTests) => unchanged({ files }, filters).ok;

	it("skips web's tests and patch coverage for the website's own docs", () => {
		expect(skips(['apps/web/README.md', 'apps/web/docs/edit-mode.md', 'apps/web/docs/diagrams/spaces.md'])).toBe(true);
		expect(skips(['apps/web/README.md'], ['web_integration'])).toBe(true);
		expect(unchanged({ files: ['apps/web/README.md'] }, webTests).lines).toEqual([
			'Nothing web_integration or web_docs selects changed from origin/main'
		]);
	});

	it('runs them for code, and says which file picked them', () => {
		expect(skips(['apps/web/README.md', 'apps/web/src/lib/venues.ts'])).toBe(false);
		expect(skips(['apps/web/src/lib/components/LocallibraryCard.svelte'])).toBe(false);
		expect(unchanged({ files: ['apps/web/README.md', 'apps/web/src/lib/venues.ts'] }, webTests)).toEqual({
			lines: ['web_integration or web_docs selects apps/web/src/lib/venues.ts'],
			ok: false
		});
	});

	it('runs them for the docs the tests read', () => {
		// src/lib/tools/docs.test.ts checks it lists every tool.
		expect(skips(['apps/web/docs/features/tools/tools.md'])).toBe(false);
		expect(skips(['README.md', '.github/CONTRIBUTING.md'])).toBe(false);
	});

	it('runs them when it has nothing to compare with', () => {
		expect(unchanged({ problem: 'no origin/main' }, webTests)).toEqual({ lines: ['no origin/main'], ok: false });
	});
});

describe('changedFiles', () => {
	const git = (cwd: string, args: string[], input?: string) =>
		execFileSync('git', args, { cwd, input, encoding: 'utf8' });

	// origin/main with base.txt, and main a commit on from it with branch.txt. fast-import writes the
	// commits as the stream says, with no identity or signing of the machine's own.
	const repo = (name: string) => {
		const repoDir = join(dir, name);

		git(dir, ['init', '-q', '-b', 'main', repoDir]);

		return repoDir;
	};

	const stream = (file: string, ref: string, from = '') =>
		`commit ${ref}\ncommitter t <t@t> 0 +0000\ndata 0\n${from}M 644 inline ${file}\ndata 2\n${file[0]}\n\n`;

	it('lists what the branch and the working tree change, new files too, once each', () => {
		const work = repo('changed');

		git(
			work,
			['fast-import', '--quiet'],
			stream('base.txt', 'refs/remotes/origin/main') +
				stream('branch.txt', 'refs/heads/main', 'from refs/remotes/origin/main\n')
		);
		git(work, ['reset', '-q', '--hard']);
		writeFileSync(join(work, 'base.txt'), 'changed');
		writeFileSync(join(work, 'branch.txt'), 'changed');
		writeFileSync(join(work, 'new.txt'), 'new');

		expect(changedFiles(work)).toEqual({ files: ['branch.txt', 'base.txt', 'new.txt'] });
	});

	it('says what to do without origin/main, in one line', () => {
		expect(verifyChanged(changedFiles(repo('bare')))).toEqual({
			lines: ["verify:changed compares with origin/main, which this checkout doesn't have: git fetch origin main"],
			ok: false
		});
	});
});

describe('verifyChanged', () => {
	const marker = join(dir, 'ran');

	it('runs only the scripts the changes picked, and says what picked them', () => {
		// In a small repository with the filters that pick the scripts, so the run snapshots that and not
		// this one.
		checkout(copied('.github/workflows/ci.yml'));

		const scripts = {
			'exit 1': ['web'],
			[`echo > "${marker}"`]: ['localtoolbox'],
			'exit 0': [EVERY_CHANGE]
		};

		const { lines, ok } = verifyChanged({ files: ['apps/localtoolbox/src/x.ts'] }, undefined, scripts);

		expect(ok).toBe(true);
		expect(existsSync(marker)).toBe(true);
		expect(lines.slice(0, 2)).toEqual([
			`echo > "${marker}": picked by apps/localtoolbox/src/x.ts`,
			'exit 0: picked by apps/localtoolbox/src/x.ts'
		]);
		expect(lines).toContain('verify:changed: every step passed');
	});

	// A drift check that keeps what it was started with.
	const drift = (into: string) =>
		checkout({
			...copied('.github/workflows/ci.yml'),
			'tools/readmes/cli.ts': `require('node:fs').writeFileSync(${JSON.stringify(into)}, JSON.stringify(process.argv.slice(2)));\n`
		});

	it.each([
		['body.md', ['drift', 'origin/main', 'body.md']],
		[undefined, ['drift', 'origin/main']]
	])("gives the diagrams' check the body %s", (body, args) => {
		const into = join(dir, `drift-${body}.json`);

		drift(into);

		expect(verifyChanged({ files: ['docs/a.md'] }, body, { [DRIFT]: [EVERY_CHANGE] }).ok).toBe(true);
		expect(JSON.parse(readFileSync(into, 'utf8'))).toEqual(args);
	});

	it('runs nothing when nothing changed', () => {
		expect(verifyChanged({ files: [] })).toEqual({
			lines: ['Nothing changed from origin/main: nothing to verify'],
			ok: true
		});
	});
});
