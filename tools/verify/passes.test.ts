import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { verify } from './run.ts';
import { steps } from './scripts.ts';

// The passes go where they do outside the tests: the scratch repository's git common dir.
delete process.env.VERIFY_PASSES;

const dir = mkdtempSync(join(tmpdir(), 'verify-passes-'));

const start = process.cwd();

afterEach(() => {
	process.chdir(start);
	vi.useRealTimers();
});

afterAll(() => rmSync(dir, { recursive: true, force: true }));

const git = (cwd: string, args: string[], input?: string) =>
	execFileSync('git', args, { cwd, input, encoding: 'utf8' });

// ci.yml's changes job, with each filter the verify scripts use: the website's selects apps/web.
const FILTERS = [
	'localtoolbox',
	'atstore',
	'repo_checks',
	'locallibrary',
	'locallibrary_readmes',
	'locallibrary_md',
	'locallibrary_dist'
];

const CI = `jobs:
  changes:
    steps:
      - id: filter
        with:
          filters: |
            web:
              - 'apps/web/**'
${FILTERS.map((filter) => `            ${filter}:\n              - '${filter}/**'\n`).join('')}`;

/** A repository with one commit of `files` and ci.yml, as the working directory. fast-import writes the commit as the stream says, with no identity or signing of the machine's own. */
const repo = (files: Record<string, string> = {}) => {
	const root = mkdtempSync(join(dir, 'repo-'));
	const all = { '.github/workflows/ci.yml': CI, ...files };

	const blobs = Object.entries(all).map(
		([path, text]) => `M 644 inline ${path}\ndata ${Buffer.byteLength(text)}\n${text}\n`
	);

	git(root, ['init', '-q', '-b', 'main']);
	git(
		root,
		['fast-import', '--quiet'],
		`commit refs/heads/main\ncommitter t <t@t> 0 +0000\ndata 0\n${blobs.join('')}\n`
	);
	git(root, ['reset', '-q', '--hard']);
	process.chdir(root);

	return root;
};

/** A PATH whose `name` appends its arguments to `log` and exits as `<log>.exit` says (0 without it). */
const logging = (log: string, ...names: string[]) => {
	const bin = mkdtempSync(join(dir, 'bin-'));

	for (const name of names) {
		writeFileSync(
			join(bin, name),
			`#!/bin/sh\necho "${name} $*" >> "${log}"\n[ -f "${log}.exit" ] && exit "$(cat "${log}.exit")"\nexit 0\n`
		);
		chmodSync(join(bin, name), 0o755);
	}

	return { ...process.env, PATH: `${bin}:${process.env.PATH}` };
};

const ran = (log: string) => (existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean) : []);

const once = (command: string) => new Map([['demo', [command]]]);

describe('a rerun', () => {
	it('skips a step that passed on the same inputs, and says when it passed', () => {
		repo({ 'a.txt': 'a' });
		const log = join(dir, 'same.log');
		const command = `echo ran >> "${log}"`;

		expect(verify('demo', once(command)).ok).toBe(true);

		const { lines, ok } = verify('demo', once(command));

		expect(ok).toBe(true);
		expect(lines[1]).toBe('demo: every step passed; 0 ran, 1 passed earlier on the same inputs');
		expect(lines[2]).toMatch(/^ {2}earlier +\d+\.\ds {2}echo ran >> .* \(passed \d{4}-\d\d-\d\d \d\d:\d\d UTC\)$/);
		expect(ran(log)).toEqual(['ran']);
	});

	it('runs a failed step again, and only that one', () => {
		repo();
		const log = join(dir, 'failed.log');
		const env = logging(log, 'cargo');
		const commands = new Map([['demo', ['cargo fmt --all --check', `echo ran >> "${log}" && test -f "${log}.fixed"`]]]);

		expect(verify('demo', commands, env).ok).toBe(false);

		writeFileSync(`${log}.fixed`, '');

		const { lines, ok } = verify('demo', commands, env);

		expect(ok).toBe(true);
		expect(lines[1]).toBe('demo: every step passed; 1 ran, 1 passed earlier on the same inputs');
		expect(ran(log)).toEqual(['cargo fmt --all --check', 'ran', 'ran']);
	});

	it('runs a step again when a file its filters select changes, and not for one they leave out', () => {
		const root = repo({ 'apps/web/a.ts': 'a', 'docs/notes.md': 'notes' });
		const log = join(dir, 'filters.log');
		const env = logging(log, 'pnpm');
		const web = new Map([['verify:changed', ['pnpm -C apps/web verify']]]);

		verify('verify:changed', web, env);
		writeFileSync(join(root, 'docs/notes.md'), 'other notes');
		expect(verify('verify:changed', web, env).lines[2]).toMatch(/^ {2}earlier /);

		writeFileSync(join(root, 'apps/web/a.ts'), 'b');
		expect(verify('verify:changed', web, env).lines[2]).toMatch(/^ {2}passed /);

		// A new file the filter selects, not yet added, counts too.
		writeFileSync(join(root, 'apps/web/new.ts'), 'new');
		expect(verify('verify:changed', web, env).lines[2]).toMatch(/^ {2}passed /);

		expect(ran(log)).toEqual(['pnpm -C apps/web verify', 'pnpm -C apps/web verify', 'pnpm -C apps/web verify']);
	});

	it("runs a step again after an edit the index's file times can't see", () => {
		// The race git calls racy: an edit of the same size, at the time the index holds for the file.
		// Without ctime, which git can be told not to trust, nothing in the file's stat changes.
		const root = repo({ 'apps/web/a.ts': 'a' });
		const file = join(root, 'apps/web/a.ts');
		const log = join(dir, 'racy.log');
		const web = new Map([['verify:changed', ['pnpm -C apps/web verify']]]);
		const then = Math.floor(Date.now() / 1000) - 60;

		git(root, ['config', 'core.trustctime', 'false']);
		utimesSync(file, then, then);
		git(root, ['update-index', '--refresh']);
		verify('verify:changed', web, logging(log, 'pnpm'));

		writeFileSync(file, 'b');
		utimesSync(file, then, then);

		expect(verify('verify:changed', web, logging(log, 'pnpm')).lines[2]).toMatch(/^ {2}passed /);
		expect(ran(log)).toHaveLength(2);
	});

	it('runs a step again when an environment variable it reads changes', () => {
		repo();
		const log = join(dir, 'env.log');
		const command = `echo ran >> "${log}"`;

		verify('demo', once(command), { ...process.env, CI: 'true' });
		verify('demo', once(command), { ...process.env, CI: '' });

		expect(ran(log)).toEqual(['ran', 'ran']);
	});

	it('shares a pass with every worktree of the clone', () => {
		const root = repo({ 'a.txt': 'a' });
		const log = join(dir, 'worktree.log');
		const command = `echo ran >> "${log}"`;

		verify('demo', once(command));
		git(root, ['worktree', 'add', '-q', '--detach', join(dir, 'worktree')]);
		process.chdir(join(dir, 'worktree'));

		expect(verify('demo', once(command)).lines[2]).toMatch(/^ {2}earlier /);
		expect(ran(log)).toEqual(['ran']);
	});

	it('keeps no pass for a step whose files changed while it ran', () => {
		const root = repo();
		const log = join(dir, 'changing.log');
		const command = `echo new > new.txt && echo ran >> "${log}"`;

		verify('demo', once(command));
		// Back to the files it started on.
		rmSync(join(root, 'new.txt'));
		verify('demo', once(command));

		expect(ran(log)).toEqual(['ran', 'ran']);
	});

	it('runs a step whose pass is a day old', () => {
		repo();
		vi.useFakeTimers({ toFake: ['Date'] });
		const log = join(dir, 'old.log');
		const command = `echo ran >> "${log}"`;

		verify('demo', once(command));
		vi.setSystemTime(Date.now() + 23 * 60 * 60 * 1000);
		verify('demo', once(command));
		vi.setSystemTime(Date.now() + 2 * 60 * 60 * 1000);
		verify('demo', once(command));

		expect(ran(log)).toEqual(['ran', 'ran']);
	});

	it('runs every step with VERIFY_ALL=1, which --all sets', () => {
		repo();
		const log = join(dir, 'all.log');
		const command = `echo ran >> "${log}"`;

		verify('demo', once(command));
		expect(verify('demo', once(command), { ...process.env, VERIFY_ALL: '1' }).lines[1]).toBe('demo: every step passed');

		expect(ran(log)).toEqual(['ran', 'ran']);
	});

	it.each([
		// Hegel's properties run in every nextest run of the workspace or a crate.
		'cargo nextest run --workspace --locked',
		'cargo nextest run -p loclib-model --locked',
		'cargo nextest run --workspace -E "test(prop_the_queue_plays_on)"',
		'cargo hegel-coverage',
		'cargo fuzz run mp4',
		'cargo +nightly fuzz-mp4',
		'pnpm -C apps/web fuzz',
		'pnpm lexicons:goat breaking',
		'node tools/readmes/cli.ts drift HEAD^1 body.md',
		'gh pr view 1',
		'npm ci --prefix apps/locallibrary/bombadil',
		'pnpm verify:rust'
	])('never skips %s', (command) => {
		repo();
		const log = join(dir, `never-${command.replaceAll(/\W/g, '-')}.log`);
		const env = logging(log, 'cargo', 'pnpm', 'node', 'gh', 'npm');

		verify('demo', once(command), env);
		verify('demo', once(command), env);

		expect(ran(log)).toHaveLength(2);
	});

	it('skips the steps of steps.json that are left once those are out, as any other', () => {
		repo();
		const log = join(dir, 'kept.log');
		const env = logging(log, 'cargo', 'pnpm', 'typos');

		const kept = [
			'cargo nextest run -p locallibrary --no-default-features --locked -E "test(commands_come_with_the_features_built_in)"',
			'cargo fmt --manifest-path fuzz/Cargo.toml --check',
			'cargo clippy --manifest-path fuzz/Cargo.toml --all-targets --locked -- -D warnings',
			'pnpm lexicons:goat lint --lint-level error',
			'pnpm policy',
			'typos'
		];

		for (const command of kept) expect([...steps.values()].flat()).toContain(command);

		verify('demo', new Map([['demo', kept]]), env);
		verify('demo', new Map([['demo', kept]]), env);

		expect(ran(log)).toHaveLength(kept.length);
	});
});

describe('VERIFY_NEXTEST_RERUN=1', () => {
	// A stand-in for cargo-nextest: `store list` prints `<log>.store`, and a run logs what it was asked
	// to rerun and exits as `<log>.exit` says.
	const nextest = (log: string, flag: string) => {
		const bin = mkdtempSync(join(dir, 'bin-'));

		writeFileSync(
			join(bin, 'cargo'),
			`#!/bin/sh
case "$*" in
  "nextest store list"*) cat "${log}.store" 2>/dev/null; exit 0 ;;
  *--rerun*) args="$*"; echo "rerun \${args##*--rerun }" >> "${log}" ;;
  *) echo "every test, recording \${NEXTEST_EXPERIMENTAL_RECORD:-off}" >> "${log}" ;;
esac
exit "$(cat "${log}.exit")"
`
		);
		chmodSync(join(bin, 'cargo'), 0o755);

		return { ...process.env, PATH: `${bin}:${process.env.PATH}`, VERIFY_NEXTEST_RERUN: flag };
	};

	const WORKSPACE = 'cargo nextest run --workspace --locked';
	const latest = '  4f2a9c1d  2026-11-28 13:14:59      0.006s       8 KB  1 passed / 1 failed  *latest\n';

	it('reruns only the tests that failed or never finished, on the same inputs', () => {
		repo();
		const log = join(dir, 'rerun.log');
		const env = nextest(log, '1');

		writeFileSync(`${log}.exit`, '1');
		writeFileSync(`${log}.store`, latest);
		expect(verify('demo', once(WORKSPACE), env).ok).toBe(false);

		writeFileSync(`${log}.exit`, '0');
		expect(verify('demo', once(WORKSPACE), env).ok).toBe(true);
		// Once they pass, the next run is a whole one again.
		verify('demo', once(WORKSPACE), env);

		expect(ran(log)).toEqual(['every test, recording 1', 'rerun 4f2a9c1d', 'every test, recording 1']);
	});

	it('runs every test when nextest recorded nothing, or no longer has the failed run', () => {
		repo();
		const log = join(dir, 'pruned.log');
		const env = nextest(log, '1');

		writeFileSync(`${log}.exit`, '1');
		verify('demo', once(WORKSPACE), env);
		writeFileSync(`${log}.store`, latest);
		verify('demo', once(WORKSPACE), env);
		writeFileSync(`${log}.store`, '');
		verify('demo', once(WORKSPACE), env);

		expect(ran(log)).toEqual(['every test, recording 1', 'every test, recording 1', 'every test, recording 1']);
	});

	it('is off without the flag', () => {
		repo();
		const log = join(dir, 'off.log');
		const env = nextest(log, '');

		writeFileSync(`${log}.exit`, '1');
		writeFileSync(`${log}.store`, latest);
		verify('demo', once(WORKSPACE), env);
		verify('demo', once(WORKSPACE), env);

		expect(ran(log)).toEqual(['every test, recording off', 'every test, recording off']);
	});

	it('leaves the other cargo steps as they are', () => {
		repo();
		const log = join(dir, 'other.log');
		const env = nextest(log, '1');

		writeFileSync(`${log}.exit`, '0');
		verify('demo', once('cargo fmt --all --check'), env);

		expect(verify('demo', once('cargo fmt --all --check'), env).lines[2]).toMatch(/^ {2}earlier /);
		expect(ran(log)).toEqual(['every test, recording off']);
	});
});
