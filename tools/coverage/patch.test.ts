import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { run } from './coverage.ts';
import { absolute, patch } from './patch.ts';

describe('absolute', () => {
	it('puts each relative source under the root, and leaves absolute ones alone', () => {
		expect(absolute('TN:\nSF:src/a.ts\nDA:1,1\nend_of_record\nSF:/w/b.rs\n', '/repo/apps/web')).toBe(
			'TN:\nSF:/repo/apps/web/src/a.ts\nDA:1,1\nend_of_record\nSF:/w/b.rs\n'
		);
	});
});

describe('patch', () => {
	const start = process.cwd();
	let dir: string;

	// A stand-in for pipx or uvx that keeps what it was given beside itself and exits with `status`.
	const runner = (name: string, status = 0) => {
		const file = join(dir, 'bin', name);

		writeFileSync(
			file,
			`#!/bin/sh\nprintf '%s\\n' "$@" > "$0.args"\nfor a; do case $a in *lcov.info) /bin/cat "$a" > "$0.lcov";; esac; done\nexit ${status}\n`
		);
		chmodSync(file, 0o755);
	};

	const given = (name: string) => readFileSync(join(dir, 'bin', `${name}.args`), 'utf8').trim().split('\n');

	const env = () => ({ PATH: join(dir, 'bin') });

	beforeEach(() => {
		// Real, as the working directory is: macOS's temporary folder is behind a link.
		dir = realpathSync(mkdtempSync(join(tmpdir(), 'patch-')));
		process.chdir(dir);
		mkdirSync('bin');
		mkdirSync('tools/coverage', { recursive: true });
		mkdirSync('apps/web/coverage', { recursive: true });
		writeFileSync(
			'tools/coverage/patch.json',
			JSON.stringify({ $schema: './patch.schema.json', lines_percent: 100, exclude: ['a/*.rs', 'b.rs'] })
		);
		writeFileSync('apps/web/coverage/lcov.info', 'SF:src/a.ts\nDA:1,1\nend_of_record\n');
	});
	afterEach(() => {
		process.chdir(start);
		rmSync(dir, { recursive: true });
	});

	it("runs CI's diff-cover with pipx: patch.json's share and every exclude, from where the branch left origin/main", () => {
		runner('pipx');

		expect(patch(['coverage/lcov.info', '--root', 'apps/web'], env())).toEqual({ lines: [], ok: true });

		const [lcov, ...rest] = given('pipx').slice(4);

		expect(given('pipx').slice(0, 4)).toEqual(['run', '--spec', 'diff-cover==11.0.0', 'diff-cover']);
		expect(rest).toEqual(['--compare-branch=origin/main', '--fail-under=100', '--exclude', 'a/*.rs', 'b.rs']);
		expect(readFileSync(join(dir, 'bin', 'pipx.lcov'), 'utf8')).toBe(
			`SF:${join(dir, 'apps/web/src/a.ts')}\nDA:1,1\nend_of_record\n`
		);
		// The rewritten report is gone afterwards.
		expect(existsSync(lcov)).toBe(false);
	});

	it('reads a report by its absolute path outside the repository as it does one inside', () => {
		runner('pipx');
		patch(['coverage/lcov.info', '--root', 'apps/web'], env());
		const inside = readFileSync(join(dir, 'bin', 'pipx.lcov'), 'utf8');
		const outside = realpathSync(mkdtempSync(join(tmpdir(), 'patch-report-')));

		try {
			writeFileSync(join(outside, 'lcov.info'), readFileSync('apps/web/coverage/lcov.info'));

			expect(patch([join(outside, 'lcov.info'), '--root', 'apps/web'], env())).toEqual({ lines: [], ok: true });
			expect(readFileSync(join(dir, 'bin', 'pipx.lcov'), 'utf8')).toBe(inside);
		} finally {
			rmSync(outside, { recursive: true });
		}
	});

	it('compares with the base given, and writes the Markdown report where asked', () => {
		runner('pipx');
		patch(['apps/web/coverage/lcov.info', '--base', 'HEAD^1', '--markdown', 'patch.md'], env());

		expect(given('pipx')).toContain('--compare-branch=HEAD^1');
		expect(given('pipx').slice(-2)).toEqual(['--format', 'markdown:patch.md']);
	});

	it('leaves out --exclude when patch.json excludes nothing', () => {
		runner('pipx');
		writeFileSync('tools/coverage/patch.json', JSON.stringify({ lines_percent: 90, exclude: [] }));
		patch(['apps/web/coverage/lcov.info'], env());

		expect(given('pipx').slice(5)).toEqual(['--compare-branch=origin/main', '--fail-under=90']);
	});

	it('fails when diff-cover does', () => {
		runner('pipx', 1);

		expect(patch(['apps/web/coverage/lcov.info'], env())).toEqual({ lines: [], ok: false });
	});

	it("runs the same diff-cover with uv's uvx where pipx isn't installed", () => {
		runner('uvx');

		expect(patch(['apps/web/coverage/lcov.info'], env())).toEqual({ lines: [], ok: true });
		expect(given('uvx').slice(0, 3)).toEqual(['--from', 'diff-cover==11.0.0', 'diff-cover']);
	});

	it('says how to install a runner when neither is there', () => {
		expect(patch(['apps/web/coverage/lcov.info'], env())).toEqual({
			lines: ['patch runs diff-cover==11.0.0 with pipx or uv: brew install pipx, or brew install uv'],
			ok: false
		});
	});

	it('is a command of cli.ts', () => {
		runner('pipx', 1);
		const path = process.env.PATH;

		process.env.PATH = join(dir, 'bin');

		try {
			expect(run(['patch', 'apps/web/coverage/lcov.info'])).toEqual({ lines: [], ok: false });
		} finally {
			process.env.PATH = path;
		}
	});

	const usage = 'usage: cli.ts patch <lcov.info> [--root <dir>] [--base <ref>] [--markdown <file>]';

	it.each([[[]], [['a.info', 'b.info']]])('%j prints how to use it', (args) => {
		expect(patch(args, env())).toEqual({ lines: [usage], ok: false });
	});

	it('names an option it has no use for', () => {
		expect(patch(['a.info', '--head', 'x'], env())).toEqual({
			lines: [expect.stringContaining("'--head'"), usage],
			ok: false
		});
	});
});
