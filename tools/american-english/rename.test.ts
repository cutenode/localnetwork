import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const RENAME = join(import.meta.dirname, 'rename.ts');

// A typos that prints the findings in findings.jsonl, as `typos --format json` does, and exits 2.
const FAKE_TYPOS = `#!/usr/bin/env node
process.stdout.write(require('node:fs').readFileSync(process.env.FINDINGS, 'utf8'));
process.exit(2);
`;

let repo = '';

beforeEach(() => {
	repo = mkdtempSync(join(tmpdir(), 'american-english-'));
	execFileSync('git', ['init', '-q'], { cwd: repo });
	mkdirSync(join(repo, '.bin'));
	writeFileSync(join(repo, '.bin/typos'), FAKE_TYPOS);
	chmodSync(join(repo, '.bin/typos'), 0o755);
});

afterEach(() => rmSync(repo, { recursive: true, force: true }));

const file = (path: string, text: string) => {
	mkdirSync(dirname(join(repo, path)), { recursive: true });
	writeFileSync(join(repo, path), text);
};

const read = (path: string) => readFileSync(join(repo, path), 'utf8');

/** Each word's findings as typos reports them: a line's byte offset, and one correction. */
const findings = (words: [path: string, word: string, fix: string, nth?: number][]) =>
	words
		.map(([path, word, fix, nth = 0]) => {
			const lines = read(path).split('\n');
			const line = lines.findIndex((l) => l.includes(word));
			let col = -1;

			for (let i = 0; i <= nth; i++) col = lines[line].indexOf(word, col + 1);
			const offset = Buffer.byteLength(lines[line].slice(0, col));

			return JSON.stringify({
				type: 'typo',
				path: `./${path}`,
				line_num: line + 1,
				byte_offset: offset,
				typo: word,
				corrections: [fix]
			});
		})
		.join('\n');

const rename = (layer: string, found = '') => {
	writeFileSync(join(repo, 'findings.jsonl'), found);

	return spawnSync(process.execPath, [RENAME, layer], {
		cwd: repo,
		encoding: 'utf8',
		env: { ...process.env, FINDINGS: join(repo, 'findings.jsonl'), PATH: `${join(repo, '.bin')}:${process.env.PATH}` }
	});
};

describe('rename.ts', () => {
	beforeEach(() => {
		file('apps/web/src/a.ts', 'const colour = 1;\n');
		file('crates/x/src/lib.rs', 'let colour = 1; // keeps `colour`, renames colour\n');
	});

	const all = () =>
		findings([
			['apps/web/src/a.ts', 'colour', 'color'],
			['crates/x/src/lib.rs', 'colour', 'color', 0],
			['crates/x/src/lib.rs', 'colour', 'color', 1],
			['crates/x/src/lib.rs', 'colour', 'color', 2]
		]);

	it("renames the web layer's files and leaves the Rust", () => {
		const { status, stderr } = rename('web', all());

		expect(status).toBe(0);
		expect(stderr).toContain('web: 1 words in 2 files');
		expect(read('apps/web/src/a.ts')).toBe('const color = 1;\n');
		expect(read('crates/x/src/lib.rs')).toBe('let colour = 1; // keeps `colour`, renames colour\n');
	});

	it("renames a Rust comment's prose and leaves its code and the code it quotes", () => {
		rename('comments', all());

		expect(read('crates/x/src/lib.rs')).toBe('let colour = 1; // keeps `colour`, renames color\n');
	});

	it("renames the Rust code's word in its own layer", () => {
		rename('color', all());

		expect(read('crates/x/src/lib.rs')).toBe('let color = 1; // keeps `color`, renames colour\n');
		expect(read('apps/web/src/a.ts')).toBe('const colour = 1;\n');
	});

	it('finds a word after a letter of more than one byte where typos says it is', () => {
		file('apps/web/src/b.ts', '// Café colour\n');
		rename('web', findings([['apps/web/src/b.ts', 'colour', 'color']]));

		expect(read('apps/web/src/b.ts')).toBe('// Café color\n');
	});

	it("refuses a layer it doesn't have", () => {
		const { status, stderr } = rename('colours');

		expect(status).not.toBe(0);
		expect(stderr).toContain('no layer colours');
	});
});

describe('the docs layer', () => {
	it("makes the kit's config the repository's, without the kit's lines, and removes the kit", () => {
		file('_typos.toml', '[default]\n');
		file(
			'tools/american-english/en-us.toml',
			[
				'# _typos.toml as it will be once the rename lands.',
				'#',
				'# typos config.',
				'[files]',
				'extend-exclude = [',
				'    # The rename kit names the British spellings it replaces (its last layer removes it)',
				'    "tools/american-english/",',
				'    "vendor/",',
				']',
				'[default]',
				'locale = "en-us"',
				''
			].join('\n')
		);
		file('tools/american-english/rename.ts', '');
		file('knip.jsonc', readFileSync(join(import.meta.dirname, '../../knip.jsonc'), 'utf8'));
		execFileSync('git', ['add', '.'], { cwd: repo });

		const { status } = rename('docs');

		expect(status).toBe(0);
		expect(read('_typos.toml')).toBe(
			'# typos config.\n[files]\nextend-exclude = [\n    "vendor/",\n]\n[default]\nlocale = "en-us"\n'
		);
		expect(existsSync(join(repo, 'tools/american-english'))).toBe(false);
		// The repository's own knip.jsonc, so the layer's edits fail here once its comments or lists move.
		expect(read('knip.jsonc')).not.toMatch(/american-english|LOC-1770|typos/);
	});
});

// The kit's config replaces _typos.toml in the last layer, so a word or pattern added to _typos.toml before then
// has to be in both, or that layer would drop it.
it('keeps every entry _typos.toml has in en-us.toml', () => {
	const entries = (path: string) =>
		readFileSync(join(import.meta.dirname, path), 'utf8')
			.split('\n')
			.map((line) => line.trim())
			.filter((line) => line && !line.startsWith('#'));

	const kit = new Set(entries('en-us.toml'));

	expect(entries('../../_typos.toml').filter((entry) => !kit.has(entry))).toEqual([]);
});
