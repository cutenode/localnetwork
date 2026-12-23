import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { run } from './coverage.ts';
import { addedLines, lcovLines, markdown, patch, percent, ranges, results } from './patch.ts';

describe('addedLines', () => {
	it("reads each file's added lines from its hunks, and skips deleted files", () => {
		const diff = [
			'diff --git a/a.ts b/a.ts',
			'--- a/a.ts',
			'+++ b/a.ts',
			'@@ -1,0 +2,3 @@ export const a = 1;',
			'+x',
			'@@ -9 +12 @@',
			'@@ -20,2 +22,0 @@',
			'diff --git a/gone.ts b/gone.ts',
			'+++ /dev/null',
			'@@ -1,2 +0,0 @@',
			'diff --git a/dir/b c.rs b/dir/b c.rs',
			'+++ b/dir/b c.rs',
			'@@ -0,0 +1,2 @@'
		].join('\n');

		expect(addedLines(diff)).toEqual(
			new Map([
				['a.ts', [2, 3, 4, 12]],
				['dir/b c.rs', [1, 2]]
			])
		);
	});
});

describe('lcovLines', () => {
	const start = process.cwd();

	beforeEach(() => process.chdir(realpathSync(tmpdir())));
	afterEach(() => process.chdir(start));

	it("sums a line's hits across records, and reads relative paths from the root", () => {
		const lcov = 'SF:src/a.ts\nDA:1,2\nDA:2,0\nend_of_record\nSF:src/a.ts\nDA:1,3\nend_of_record\n';

		expect(lcovLines(lcov, 'apps/web').get('apps/web/src/a.ts')).toEqual(
			new Map([
				[1, 5],
				[2, 0]
			])
		);
	});

	it('takes absolute paths as they are, relative to the working directory', () => {
		const lcov = `SF:${join(realpathSync(tmpdir()), 'x/b.rs')}\nDA:4,1\nend_of_record\n`;

		expect([...lcovLines(lcov, 'apps/web').keys()]).toEqual(['x/b.rs']);
	});

	it("counts a line with only branch data as missed while one of its branches is, and its branches' runs otherwise", () => {
		const lcov = 'SF:a.ts\nBRDA:3,0,0,1\nBRDA:3,0,1,-\nBRDA:5,0,0,2\nBRDA:5,0,1,1\nend_of_record\n';

		expect(lcovLines(lcov, '.').get('a.ts')).toEqual(
			new Map([
				[3, 0],
				[5, 3]
			])
		);
	});

	it("gives a line its branches' runs when its DA says 0, and keeps a DA count over its branches'", () => {
		const lcov = 'SF:a.ts\nDA:3,0\nDA:4,7\nBRDA:3,0,0,2\nBRDA:4,0,0,0\nend_of_record\n';

		expect(lcovLines(lcov, '.').get('a.ts')).toEqual(
			new Map([
				[3, 2],
				[4, 7]
			])
		);
	});

	it("gives a function's line with no DA the function's hits, in both FN forms", () => {
		const lcov = 'SF:a.ts\nFN:1,f\nFN:5,9,g\nFN:7,h\nDA:7,4\nFNDA:3,f\nFNDA:0,g\nFNDA:0,h\nFNDA:1,unknown\nend_of_record\n';

		expect(lcovLines(lcov, '.').get('a.ts')).toEqual(
			new Map([
				[7, 4],
				[1, 3],
				[5, 0]
			])
		);
	});
});

describe('results', () => {
	const lines = new Map([
		['B.ts', new Map([[1, 0]])],
		['c.ts', new Map([[1, 1]])],
		[
			'a.ts',
			new Map([
				[1, 1],
				[2, 0],
				[3, 1]
			])
		],
		['skip/c.rs', new Map([[1, 0]])]
	]);

	it('keeps the lines the report measures, lists files by path ignoring case, and leaves out excluded and unmeasured ones', () => {
		const added = new Map([
			['c.ts', [1]],
			['a.ts', [3, 2, 9]],
			['B.ts', [1]],
			['skip/c.rs', [1]],
			['config.json', [1, 2]],
			['a.test.ts', [4]]
		]);

		expect(results(added, lines, ['skip/**'])).toEqual([
			{ path: 'a.ts', measured: 2, missing: [2] },
			{ path: 'B.ts', measured: 1, missing: [1] },
			{ path: 'c.ts', measured: 1, missing: [] }
		]);
	});
});

describe('percent', () => {
	it('truncates to a whole percent, and is 100 with nothing measured', () => {
		expect(percent([{ path: 'a', measured: 3, missing: [1] }])).toBe(66);
		expect(percent([])).toBe(100);
	});
});

describe('ranges', () => {
	it('joins each run of consecutive lines as first-last', () => {
		expect(ranges([1, 3, 4, 5, 7, 8])).toBe('1,3-5,7-8');
	});
});

describe('markdown', () => {
	it("says so when the diff has no measured lines, as diff-cover's report did", () => {
		expect(markdown('HEAD^1', [])).toBe(
			'# Diff Coverage\n## Diff: HEAD^1...HEAD, staged and unstaged changes\n\nNo lines with coverage information in this diff.\n\n'
		);
	});

	it("lists each file and the totals in diff-cover's layout, then each missed line in its source", () => {
		const source = Array.from({ length: 20 }, (_, index) => `line ${index + 1}`).join('\n');

		const files = [
			{ path: 'a.ts', measured: 3, missing: [2, 7, 18] },
			{ path: 'b.ts', measured: 1, missing: [] }
		];

		expect(markdown('origin/main', files, () => source)).toBe(
			[
				'# Diff Coverage',
				'## Diff: origin/main...HEAD, staged and unstaged changes',
				'',
				'- a&#46;ts (0.0%): Missing lines 2,7,18',
				'- b&#46;ts (100%)',
				'',
				'## Summary',
				'',
				'- **Total**: 4 lines',
				'- **Missing**: 3 lines',
				'- **Coverage**: 25%',
				'',
				'',
				'## a&#46;ts',
				'',
				'```',
				...[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map(
					(line) => `${[2, 7].includes(line) ? '!' : ' '} ${`${line}`.padStart(2)} line ${line}`
				),
				'```',
				'',
				'---',
				'',
				'```',
				...[14, 15, 16, 17, 18, 19, 20].map((line) => `${line === 18 ? '!' : ' '} ${line} line ${line}`),
				'```',
				'',
				'---',
				''
			].join('\n')
		);
	});

	it('says one line in the singular', () => {
		expect(markdown('b', [{ path: 'a', measured: 1, missing: [] }])).toContain(
			'- **Total**: 1 line\n- **Missing**: 0 lines\n'
		);
	});
});

describe('patch', () => {
	const start = process.cwd();
	let dir: string;

	const git = (...args: string[]) =>
		execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], {
			encoding: 'utf8'
		});

	const write = (path: string, text: string) => writeFileSync(path, text);

	// Ten lines, the ones in `changed` rewritten.
	const source = (changed: number[] = []) =>
		Array.from({ length: 10 }, (_, index) => (changed.includes(index + 1) ? `new ${index + 1}` : `old ${index + 1}`)).join(
			'\n'
		) + '\n';

	const lcov = (hits: Record<number, number>) =>
		`SF:src/a.ts\n${Object.entries(hits)
			.map(([line, count]) => `DA:${line},${count}`)
			.join('\n')}\nend_of_record\n`;

	beforeEach(() => {
		// Real, as the working directory is: macOS's temporary folder is behind a link.
		dir = realpathSync(mkdtempSync(join(tmpdir(), 'patch-')));
		process.chdir(dir);
		git('init', '-q', '-b', 'main');
		mkdirSync('tools/coverage', { recursive: true });
		mkdirSync('apps/web/src', { recursive: true });
		write(
			'tools/coverage/patch.json',
			JSON.stringify({ $schema: './patch.schema.json', lines_percent: 100, exclude: ['apps/web/src/skip.ts'] })
		);
		write('apps/web/src/a.ts', source());
		git('add', '.');
		git('commit', '-q', '-m', 'base');
		git('switch', '-q', '-c', 'work');
	});
	afterEach(() => {
		process.chdir(start);
		rmSync(dir, { recursive: true });
	});

	it('passes when the tests run every changed line the report measures, staged and unstaged edits included', () => {
		write('apps/web/src/a.ts', source([2]));
		git('commit', '-qam', 'change');
		write('apps/web/src/a.ts', source([2, 4]));
		git('add', '.');
		write('apps/web/src/a.ts', source([2, 4, 6]));
		write('apps/web/lcov.info', lcov({ 1: 0, 2: 1, 4: 1, 6: 3 }));

		const { lines, ok } = patch(['lcov.info', '--root', 'apps/web', '--base', 'main']);

		expect(ok).toBe(true);
		expect(lines).toContain('- **Coverage**: 100%');
	});

	it('fails on a changed line no test ran, says so, and writes the Markdown report where asked', () => {
		write('apps/web/src/a.ts', source([3, 5]));
		write('apps/web/src/skip.ts', 'x\n');
		git('add', '.');
		write('apps/web/lcov.info', `${lcov({ 3: 0, 5: 1 })}SF:src/skip.ts\nDA:1,0\nend_of_record\n`);

		const { lines, ok } = patch(['lcov.info', '--root', 'apps/web', '--base', 'main', '--markdown', 'out.md']);

		expect(ok).toBe(false);
		expect(lines).toContain('- apps/web/src/a&#46;ts (50.0%): Missing lines 3');
		expect(lines.at(-1)).toBe("patch: 50% of the changed lines ran, under patch.json's 100%");
		expect(readFileSync('out.md', 'utf8')).toBe(`${lines.slice(0, -2).join('\n')}\n`);
	});

	it("leaves out untracked files, as CI's checkout has none", () => {
		write('apps/web/src/new.ts', 'x\n');
		write('apps/web/lcov.info', 'SF:src/new.ts\nDA:1,0\nend_of_record\n');

		expect(patch(['lcov.info', '--root', 'apps/web', '--base', 'main']).ok).toBe(true);
	});

	it('compares with origin/main by default, and says when the checkout lacks the base', () => {
		write('apps/web/lcov.info', '');

		expect(patch(['apps/web/lcov.info'])).toEqual({
			lines: ["patch compares with origin/main, which this checkout doesn't have"],
			ok: false
		});
	});

	it('is a command of cli.ts', () => {
		write('apps/web/lcov.info', '');

		expect(run(['patch', 'apps/web/lcov.info', '--base', 'main']).ok).toBe(true);
	});

	const usage = 'usage: cli.ts patch <lcov.info> [--root <dir>] [--base <ref>] [--markdown <file>]';

	it.each([[[]], [['a.info', 'b.info']]])('%j prints how to use it', (args) => {
		expect(patch(args)).toEqual({ lines: [usage], ok: false });
	});

	it('names an option it has no use for', () => {
		expect(patch(['a.info', '--head', 'x'])).toEqual({ lines: [expect.stringContaining("'--head'"), usage], ok: false });
	});
});
