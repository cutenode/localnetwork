import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { type App, apps, setup } from './setup.ts';

// Each step appends its app's name to a log in the root, so a test can read what ran and where.
const log = (text: string) => `node -e "require('fs').appendFileSync('ran.log', '${text} ')"`;

const FAIL = 'node -e "process.exit(3)"';

const app = (name: string, steps: string[], needs: App['needs'] = []): App => ({
	name,
	needs,
	steps,
	next: `use ${name}`
});

const need = (name: string, probe: App['needs'][number]['probe'], install: string) => ({ name, probe, install });

const scratch = () => mkdtempSync(join(tmpdir(), 'setup-'));

const ran = (root: string) => (existsSync(join(root, 'ran.log')) ? readFileSync(join(root, 'ran.log'), 'utf8') : '');

describe('apps', () => {
	it('reads each setup file, named by its file', () => {
		const dir = scratch();
		const { name: _, ...web } = app('web', ['pnpm install']);

		mkdirSync(join(dir, 'nested'));
		writeFileSync(join(dir, 'web.json'), JSON.stringify(web));
		writeFileSync(join(dir, 'README.md'), 'not a setup file');

		expect(apps(dir)).toEqual([app('web', ['pnpm install'])]);
	});

	it("finds this repository's apps", () => {
		expect(apps(join(import.meta.dirname, 'apps')).map(({ name }) => name)).toEqual([
			'locallibrary',
			'localtoolbox',
			'web'
		]);
	});
});

describe('setup', () => {
	it("runs every app's steps from the root in order, a shared step once, and says what's next", () => {
		const root = scratch();
		const both = [app('a', [log('a'), log('shared')]), app('b', [log('shared'), log('b')])];

		expect(setup([], both, root)).toEqual({
			lines: ['', 'bootstrap done. Next:', '  a: use a', '  b: use b'],
			ok: true
		});
		expect(ran(root)).toBe('a shared b ');
	});

	it('runs only the apps it names', () => {
		const root = scratch();

		expect(setup(['b'], [app('a', [log('a')]), app('b', [log('b')])], root).ok).toBe(true);
		expect(ran(root)).toBe('b ');
	});

	it('stops at the first failing step, naming its app and command', () => {
		const root = scratch();

		expect(setup([], [app('a', [log('a')]), app('b', [FAIL, log('b')]), app('c', [log('c')])], root)).toEqual({
			lines: ['', `bootstrap stopped: b's step \`${FAIL}\` failed`],
			ok: false
		});
		expect(ran(root)).toBe('a ');
	});

	it('names every missing tool with its install line before running anything', () => {
		const root = scratch();
		const node = need('Node.js', ['node', '--version'], 'fnm');
		const gone = need('gone', ['setup-test-no-such-tool'], 'get it');
		const broken = need('broken', ['node', '-e', 'process.exit(1)'], 'start it');

		expect(setup([], [app('a', [log('a')], [node, gone]), app('b', [log('b')], [broken])], root)).toEqual({
			lines: ['a needs gone: get it', 'b needs broken: start it'],
			ok: false
		});
		expect(ran(root)).toBe('');
	});

	it('names an app it has no setup for, and the ones it has', () => {
		expect(setup(['web', 'nope'], [app('web', [log('web')])], scratch())).toEqual({
			lines: ['no setup for nope: pick from web'],
			ok: false
		});
	});
});
