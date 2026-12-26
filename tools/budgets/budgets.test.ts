import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { lineRaises } from '../pr-meta/pr-meta.ts';
import { type Budget, type Measured, compared, declared, loosened, problems, run, spread, table } from './budgets.ts';

const budget = (allowance = 10): Budget => ({
	$schema: '../budget.schema.json',
	job: 'pull-request',
	metrics: { binary: { allowance, unit: 'bytes', measures: 'The release binary.' } }
});

const names: Budget = {
	$schema: '../budget.schema.json',
	job: 'pull-request',
	metrics: { cli: { allowance: 0, unit: 'packages', measures: 'Packages the CLI links.' } }
};

describe('compared', () => {
	it('gives each metric its growth over the base', () => {
		expect(compared('size', budget(), { binary: 1000 }, { binary: 1004 })).toEqual([
			{
				metric: 'size/binary',
				unit: 'bytes',
				base: 1000,
				head: 1004,
				growth: 4,
				added: [],
				allowance: 10,
				measures: 'The release binary.'
			}
		]);
	});
	it('counts the names a list gained, not the ones it lost', () => {
		expect(compared('deps', names, { cli: ['a', 'b'] }, { cli: ['b', 'c', 'd'] })[0]?.growth).toBe(2);
	});
	it('gives no growth without a base, or between a count and a list', () => {
		expect(compared('size', budget(), undefined, { binary: 5 })[0]?.growth).toBeUndefined();
		expect(compared('size', budget(), {}, { binary: 5 })[0]?.growth).toBeUndefined();
		expect(compared('size', budget(), { binary: ['a'] }, { binary: 5 })[0]?.growth).toBe(0);
	});
});

const none = new Map<string, number>();

describe('problems', () => {
	const rows = (base: Measured | undefined, head: Measured) => compared('size', budget(), base, head);

	it('passes growth up to the allowance, and any shrinking', () => {
		expect(problems(rows({ binary: 1000 }, { binary: 1010 }), 1, none)).toEqual([]);
		expect(problems(rows({ binary: 1000 }, { binary: 10 }), 1, none)).toEqual([]);
	});
	it('fails one unit over the allowance', () => {
		expect(problems(rows({ binary: 1000 }, { binary: 1011 }), 1, none)).toEqual([
			"size/binary: 11 bytes more than its base, 1 over what's allowed: if it's meant, add a commit with the trailer `Budget-Raise: size/binary +1: <why>` in its last paragraph. Measures: The release binary."
		]);
	});
	it("allows each of a merge queue group's pull requests its allowance", () => {
		expect(problems(rows({ binary: 1000 }, { binary: 1020 }), 2, none)).toEqual([]);
		expect(problems(rows({ binary: 1000 }, { binary: 1021 }), 2, none)).toHaveLength(1);
	});
	// #759 shrank a command #762 then grew by more than its allowance: over main, as a group is
	// measured, the two grew it by less than one's.
	it('passes a group whose second pull request grows back what the first shrank', () => {
		const command = (counted: Measured) => compared('cli', budget(111_031), { binary: 110_752_363 }, counted);

		expect(problems(command({ binary: 110_669_104 }), 1, none)).toEqual([]);
		expect(problems(command({ binary: 110_789_863 }), 2, none)).toEqual([]);
		expect(problems(command({ binary: 110_752_363 + 2 * 111_031 + 1 }), 2, none)).toHaveLength(1);
	});
	it('allows a declared raise on top of the allowance, and asks for what it still lacks', () => {
		const raised = new Map([['size/binary', 100]]);

		expect(problems(rows({ binary: 1000 }, { binary: 1110 }), 1, raised)).toEqual([]);
		expect(problems(rows({ binary: 1000 }, { binary: 1115 }), 1, raised)).toEqual([
			"size/binary: 115 bytes more than its base, 5 over what's allowed: if it's meant, add a commit with the trailer `Budget-Raise: size/binary +5: <why>` in its last paragraph. Measures: The release binary."
		]);
	});
	it('passes a metric with no base, and fails one nothing measured', () => {
		expect(problems(rows(undefined, { binary: 9000 }), 1, none)).toEqual([]);
		expect(problems(rows({ binary: 1 }, {}), 1, none)).toEqual([
			'size/binary: not measured. Measures: The release binary.'
		]);
	});
	it("rounds a release size's raise up to a whole 16 KiB, so a later merge of main needs no second one", () => {
		const trailer = (head: number) =>
			problems(
				compared('size-x86_64-unknown-linux-gnu', budget(), { binary: 1000 }, { binary: head }),
				1,
				none
			)[0]?.split('`')[1];

		expect(trailer(1010 + 16_384)).toBe('Budget-Raise: size-x86_64-unknown-linux-gnu/binary +16384: <why>');
		expect(trailer(1010 + 16_385)).toBe('Budget-Raise: size-x86_64-unknown-linux-gnu/binary +32768: <why>');
	});
	it("suggests the exact raise for a frame's allocated bytes", () => {
		const frame: Budget = {
			...budget(),
			metrics: { 'library.bytes': { allowance: 0, unit: 'bytes', measures: 'Bytes allocated by a frame.' } }
		};

		expect(problems(compared('tui', frame, { 'library.bytes': 10 }, { 'library.bytes': 13 }), 1, none)).toEqual([
			"tui/library.bytes: 3 bytes more than its base, 3 over what's allowed: if it's meant, add a commit with the trailer `Budget-Raise: tui/library.bytes +3: <why>` in its last paragraph. Measures: Bytes allocated by a frame."
		]);
	});
	it('names the packages a list gained', () => {
		const grown = compared('deps', names, { cli: ['a'] }, { cli: ['a', 'b', 'c'] });
		expect(problems(grown, 1, none)).toEqual([
			"deps/cli: b, c added, 2 over what's allowed: if it's meant, add a commit with the trailer `Budget-Raise: deps/cli +2: <why>` in its last paragraph. Measures: Packages the CLI links."
		]);
	});
});

describe('declared', () => {
	it('sums the trailers of each metric, as git log prints them', () => {
		const log =
			'Budget-Raise: size/binary +100: a decoder\n\nbudget-raise: size/binary +20: its tables\r\nBudget-Raise: deps/cli +1: rustls\n';

		expect(declared(lineRaises(log))).toEqual(
			new Map([
				['size/binary', 120],
				['deps/cli', 1]
			])
		);
	});
});

describe('table', () => {
	it('shows counts, lists and a missing base', () => {
		const rows = [
			...compared('size', budget(), { binary: 1000 }, { binary: 1004 }),
			...compared('size', budget(), { binary: 1000 }, { binary: 990 }),
			...compared('deps', names, undefined, { cli: ['a', 'b'] })
		];

		expect(table(rows)).toEqual([
			'| Metric | Base | Head | Growth | Allowance |',
			'| --- | --- | --- | --- | --- |',
			'| size/binary | 1000 | 1004 | +4 | 10 bytes |',
			'| size/binary | 1000 | 990 | -10 | 10 bytes |',
			'| deps/cli |  | 2 names | no base | 0 packages |'
		]);
	});
});

describe('spread', () => {
	it("gives a count's range, and the names not in every run", () => {
		expect(spread([1000, 1003, 998])).toBe(5);
		expect(
			spread([
				['a', 'b'],
				['a', 'c'],
				['a', 'b']
			])
		).toBe(2);
		expect(spread([])).toBe(0);
	});
});

describe('loosened', () => {
	it('names a widened allowance, and a metric or area that went', () => {
		expect(loosened('size', budget(10), budget(11))).toEqual(['size/binary']);
		expect(loosened('size', budget(10), { ...budget(10), metrics: {} })).toEqual(['size/binary']);
		expect(loosened('size', budget(10), undefined)).toEqual(['size/binary']);
	});
	it('takes a narrower or equal allowance', () => {
		expect(loosened('size', budget(10), budget(9))).toEqual([]);
		expect(loosened('size', budget(10), budget(10))).toEqual([]);
	});
});

describe('the commands', () => {
	const start = process.cwd();
	let dir: string;

	const git = (...args: string[]) =>
		execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
			encoding: 'utf8'
		}).trim();

	const write = (name: string, body: Budget | Measured) => writeFileSync(name, `${JSON.stringify(body, null, '\t')}\n`);

	const commit = (message: string) => {
		git('add', '.');
		git('commit', '-qm', message);

		return git('rev-parse', 'HEAD');
	};

	beforeEach(() => {
		dir = mkdtempSync(join(tmpdir(), 'budgets-'));
		process.chdir(dir);
		mkdirSync('benchmarks/budgets', { recursive: true });
		mkdirSync('base');
		mkdirSync('head');
		write('benchmarks/budgets/size.json', budget());
		writeFileSync('raises.md', '');
	});
	afterEach(() => {
		process.chdir(start);
		rmSync(dir, { recursive: true });
	});

	describe('check', () => {
		it('fails growth past the allowance, saying what the metric measures, with the table above', () => {
			write('base/size.json', { binary: 1000 });
			write('head/size.json', { binary: 1011 });
			const { lines, ok } = run(['check', 'pull-request', 'base', 'head', 'raises.md']);
			expect(ok).toBe(false);
			expect(lines.slice(2)).toEqual([
				'| size/binary | 1000 | 1011 | +11 | 10 bytes |',
				'',
				"size/binary: 11 bytes more than its base, 1 over what's allowed: if it's meant, add a commit with the trailer `Budget-Raise: size/binary +1: <why>` in its last paragraph. Measures: The release binary."
			]);
		});
		it('passes growth within the allowance times the entries, and a declared raise', () => {
			write('base/size.json', { binary: 1000 });
			write('head/size.json', { binary: 1020 });
			expect(run(['check', 'pull-request', 'base', 'head', 'raises.md', '2']).ok).toBe(true);
			expect(run(['check', 'pull-request', 'base', 'head', 'raises.md']).ok).toBe(false);
			writeFileSync('raises.md', 'Budget-Raise: size/binary +10: a new decoder\n');
			expect(run(['check', 'pull-request', 'base', 'head', 'raises.md']).ok).toBe(true);
		});
		it('passes anything with no base measured', () => {
			write('head/size.json', { binary: 9999 });
			expect(run(['check', 'pull-request', 'none', 'head', 'raises.md']).ok).toBe(true);
		});
		it('fails an area nothing measured, and a metric with no budget', () => {
			expect(run(['check', 'pull-request', 'base', 'head', 'raises.md']).lines.at(-1)).toBe(
				'size: nothing measured, no head/size.json'
			);
			write('head/size.json', { binary: 1, other: 2 });
			expect(run(['check', 'pull-request', 'base', 'head', 'raises.md']).lines.at(-1)).toBe(
				'size/other: measured, but has no budget'
			);
		});
		it('reads no raises file when none is given', () => {
			rmSync('raises.md');
			write('base/size.json', { binary: 1000 });
			write('head/size.json', { binary: 1005 });
			expect(run(['check', 'pull-request', 'base', 'head']).ok).toBe(true);
			write('head/size.json', { binary: 1011 });
			expect(run(['check', 'pull-request', 'base', 'head']).ok).toBe(false);
		});
		it('leaves the areas of other jobs alone', () => {
			expect(run(['check', 'weekly', 'base', 'head', 'raises.md']).ok).toBe(true);
		});
	});

	// #1356's merge group: a raise sized on an AMD runner's numbers, judged on an Intel runner
	// against a base another runner measured, failed by 817 instructions (run 51677869383).
	describe('remeasure', () => {
		const release = (metrics: Budget['metrics']): Budget => ({
			$schema: '../budget.schema.json',
			job: 'release',
			metrics
		});

		const sort = { allowance: 1000, unit: 'instructions', measures: 'tracks --sort.' };
		const binary = { allowance: 10, unit: 'bytes', measures: 'The release binary.' };
		const args = (base: string) => ['release', base, 'head', 'raises.md'];

		beforeEach(() => {
			write('benchmarks/budgets/cli.json', release({ tracks_sort: sort }));
			mkdirSync('here');
			write('base/cli.json', { tracks_sort: 100_000 });
			write('here/cli.json', { tracks_sort: 102_500 });
		});

		it("measures the base again when only an instruction count is over, and judges against this runner's", () => {
			write('head/cli.json', { tracks_sort: 103_000 });
			expect(run(['check', ...args('base')]).ok).toBe(false);
			expect(run(['remeasure', ...args('base')])).toEqual({
				lines: ['Over only on instruction counts: cli/tracks_sort'],
				ok: true
			});
			expect(run(['check', ...args('here')]).ok).toBe(true);
		});
		it('still fails a count that grew on this runner too', () => {
			write('head/cli.json', { tracks_sort: 104_000 });
			expect(run(['remeasure', ...args('base')]).ok).toBe(true);
			expect(run(['check', ...args('here')]).lines.at(-1)).toMatch(
				/^cli\/tracks_sort: 1500 instructions more than its base, 500 over/
			);
		});
		it("doesn't when nothing is over", () => {
			write('head/cli.json', { tracks_sort: 100_500 });
			expect(run(['remeasure', ...args('base')]).ok).toBe(false);
		});
		it("doesn't when a size or an unmeasured count fails too, which no runner settles", () => {
			write('benchmarks/budgets/cli.json', release({ tracks_sort: sort, binary }));
			write('base/cli.json', { tracks_sort: 100_000, binary: 1000 });
			write('head/cli.json', { tracks_sort: 103_000, binary: 1011 });
			expect(run(['remeasure', ...args('base')]).ok).toBe(false);
			write('head/cli.json', { binary: 1000 });
			expect(run(['remeasure', ...args('base')]).ok).toBe(false);
			rmSync('head/cli.json');
			expect(run(['remeasure', ...args('base')]).ok).toBe(false);
		});
	});

	describe('noise', () => {
		it("fails a metric whose runs spread over half its allowance, and lists every metric's spread", () => {
			for (const [runDir, binary] of [
				['one', 1000],
				['two', 1005],
				['three', 1002]
			] as const) {
				mkdirSync(runDir);
				write(`${runDir}/size.json`, { binary });
			}

			// A run that didn't measure the metric doesn't count.
			mkdirSync('four');
			write('four/size.json', {});

			expect(run(['noise', 'pull-request', 'one', 'two', 'three', 'four'])).toEqual({
				lines: ['| Metric | Spread | Allowance |', '| --- | --- | --- |', '| size/binary | 5 | 10 bytes |', ''],
				ok: true
			});
			write('benchmarks/budgets/size.json', budget(9));
			expect(run(['noise', 'pull-request', 'one', 'two', 'three', 'none']).lines.at(-1)).toBe(
				'size/binary: runs of one commit spread 5 bytes, over half its allowance of 9'
			);
		});
	});

	describe('raises', () => {
		it('fails a widened allowance the body leaves out, and passes it declared', () => {
			git('init', '-q');
			commit('base');
			write('benchmarks/budgets/size.json', budget(20));
			expect(run(['raises', 'HEAD', 'raises.md'])).toEqual({
				lines: [
					"size/binary: loosened: if it's meant, add a commit with the trailer `Budget-Raise: size/binary +0: <why>` in its last paragraph"
				],
				ok: false
			});
			writeFileSync('raises.md', 'Budget-Raise: size/binary +0: a noisier metric\n');
			expect(run(['raises', 'HEAD', 'raises.md'])).toEqual({ lines: [], ok: true });
		});
		it('counts a budget file taken away', () => {
			git('init', '-q');
			commit('base');
			rmSync('benchmarks/budgets/size.json');
			expect(run(['raises', 'HEAD', 'raises.md']).ok).toBe(false);
		});
	});

	describe('current', () => {
		it("fails a base from before the branch's last change to the budget tooling", () => {
			git('init', '-q', '-b', 'main');
			mkdirSync('tools/budgets', { recursive: true });
			writeFileSync('tools/budgets/cli.ts', '1');
			const old = commit('old tooling');
			writeFileSync('tools/budgets/cli.ts', '2');
			const tooling = commit('new tooling');
			writeFileSync('raises.md', 'unrelated');
			const later = commit('after it');
			const short = tooling.slice(0, 9);
			expect(run(['current', old, 'main', 'owner/repo', '7'])).toEqual({
				lines: [
					`${old} predates ${short}, main's last change to tools/budgets/, so this would check with old tooling. Close and reopen the pull request once \`gh api repos/owner/repo/pulls/7 --jq .merge_commit_sha\` prints a merge commit whose first parent contains ${short}, and update the branch only if that doesn't happen.`
				],
				ok: false
			});
			expect(run(['current', tooling, 'main', 'owner/repo', '7'])).toEqual({ lines: [], ok: true });
			expect(run(['current', later, 'main', 'owner/repo', '7']).ok).toBe(true);
		});
	});

	it.each([
		[[]],
		[['current', 'HEAD', 'main']],
		[['check', 'pull-request', 'base']],
		[['check', 'pull-request', 'base', 'head', 'raises.md', '0']],
		[['check', 'pull-request', 'base', 'head', 'raises.md', '1.5']],
		[['remeasure', 'release', 'base']],
		[['raises', 'HEAD']],
		[['noise', 'pull-request', 'one']],
		[['other', 'a', 'b']]
	])('%j prints how to use it', (args) => {
		expect(run(args).ok).toBe(false);
	});
});
