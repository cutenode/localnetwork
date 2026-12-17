import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { run } from './commands.ts';
import { FIELDS, rendered, rowsIn } from './pr-meta.ts';

describe('run', () => {
	const start = process.cwd();
	const path = process.env.PATH;
	let dir: string;

	const pulls = (...bodies: [number, string][]) =>
		writeFileSync('pulls.json', JSON.stringify(bodies.map(([number, body]) => ({ number, body }))));

	beforeEach(() => {
		dir = mkdtempSync(join(tmpdir(), 'pr-meta-'));
		process.chdir(dir);
		// In place of gh: `pr list` prints pulls.json, and `pr edit <n> --body-file -` saves its input as edited/<n>.
		mkdirSync('bin');
		mkdirSync('edited');
		writeFileSync(
			'bin/gh',
			`#!/usr/bin/env bash\nif [ "$2" = list ]; then cat "${dir}/pulls.json"; else cat > "${dir}/edited/$3"; fi\n`
		);
		chmodSync('bin/gh', 0o755);
		process.env.PATH = `${join(dir, 'bin')}:${path}`;
	});
	afterEach(() => {
		process.chdir(start);
		process.env.PATH = path;
		delete process.env.BODY;
		delete process.env.BRANCH;
		rmSync(dir, { recursive: true });
	});

	it("prints the raises in each body's table as trailers", () => {
		writeFileSync('a.md', rendered([{ field: FIELDS.raise, value: '`web/js +10`: a font' }]));
		writeFileSync('b.md', 'No raises.\n');

		expect(run(['raises', 'a.md', 'b.md'])).toEqual({ lines: ['Budget-Raise: web/js +10: a font'], ok: true });
	});

	it('says which open pull requests it would move, and changes none without --apply', () => {
		pulls([1, 'Fixes LOC-1\n\ndiagrams-checked: apps/a.md: why\n'], [2, 'Nothing to move.\n']);

		expect(run(['move'])).toEqual({ lines: ['#1: would move 2 rows into the table'], ok: true });
		expect(existsSync('edited/1')).toBe(false);
	});

	it('writes the moved bodies with --apply, and finds nothing left after', () => {
		pulls([1, 'Fixes LOC-1\n\nText.\n']);

		expect(run(['move', '--apply'])).toEqual({ lines: ['#1: moved 1 row into the table'], ok: true });

		const edited = readFileSync('edited/1', 'utf8');

		expect(rowsIn(edited)).toEqual([{ field: FIELDS.issue, value: 'Fixes LOC-1' }]);
		pulls([1, edited]);
		expect(run(['move', '--apply'])).toEqual({
			lines: ['Every open pull request has its lines in the table.'],
			ok: true
		});
	});

	it.each([
		['Some context.\n\nPart of LOC-44', 'bnb/some-feature', ['LOC-44']],
		['Fixes LOC-3 <!-- Fixes LOC-12 -->', 'bnb/loc-9-reader', ['LOC-3', 'LOC-9']]
	])('names the issues in %j on %s', (BODY, BRANCH, issues) => {
		process.env.BODY = BODY;
		process.env.BRANCH = BRANCH;

		expect(run(['issue'])).toEqual({ lines: issues, ok: true });
	});

	it('fails when the body and branch name no issue, or are missing', () => {
		expect(run(['issue'])).toEqual({ lines: [], ok: false });

		process.env.BODY = 'Related to LOC-12';
		process.env.BRANCH = 'bnb/loc-foo';

		expect(run(['issue'])).toEqual({ lines: [], ok: false });
	});

	it.each([[[]], [['raises']], [['issue', 'x']], [['move', '--yes']], [['move', '--apply', 'x']], [['other']]])(
		'prints its usage for %j',
		(args) => {
			expect(run(args)).toEqual({
				lines: ['usage: cli.ts raises <body-file>... | cli.ts move [--apply] | cli.ts issue | cli.ts enrich'],
				ok: false
			});
		}
	);
});
