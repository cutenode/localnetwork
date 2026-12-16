import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
	type Floors,
	type Percents,
	type Report,
	type Totals,
	byCrate,
	checkTotals,
	crateOf,
	problems,
	ratcheted,
	run,
	thresholds
} from './coverage.ts';

const counts = (count: number, covered: number) => ({
	lines: { count, covered },
	functions: { count, covered },
	regions: { count, covered }
});

const report = (...files: [string, number, number][]): Report => ({
	data: [{ files: files.map(([filename, count, covered]) => ({ filename, summary: counts(count, covered) })) }]
});

const all = (value: number): Percents => ({ lines: value, functions: value, regions: value });

// Line totals of two Hegel coverage runs of one commit (LOC-1425), the second just under 95.1%.
const totals = (linesCovered: number): Totals => ({
	data: [
		{
			totals: {
				lines: { count: 107190, covered: linesCovered },
				functions: { count: 17979, covered: 16955 },
				regions: { count: 241588, covered: 225484 }
			}
		}
	]
});

const ciFloors = new Map([
	['lines', 95.1],
	['functions', 93.9],
	['regions', 93.3]
] as const);

describe('the cargo aliases', () => {
	const config = readFileSync(join(import.meta.dirname, '../../.cargo/config.toml'), 'utf8');

	it('hold the workspace to a threshold for each metric', () => {
		expect([...thresholds(config).keys()].sort()).toEqual(['functions', 'lines', 'regions']);
	});

	it('leave out the same files from both reports', () => {
		const ignored = (alias: string) =>
			new RegExp(`^${alias} = ".*--ignore-filename-regex (\\S+)"$`, 'm').exec(config)?.[1];

		expect(ignored('coverage')).toMatch(/tests/);
		expect(ignored('coverage-report')).toBe(ignored('coverage'));
	});
});

describe('crateOf', () => {
	it.each([
		['/home/runner/work/localnetwork/localnetwork/crates/loclib-model/src/lib.rs', 'crates/loclib-model'],
		['apps/locallibrary/src/tui/app.rs', 'apps/locallibrary'],
		['plugins/sound/src/lib.rs', 'plugins/sound'],
		['vendor/rekordbox-pdb/src/lib.rs', 'vendor/rekordbox-pdb']
	])('puts %s in %s', (filename, crate) => {
		expect(crateOf(filename)).toBe(crate);
	});

	it('leaves out a file in no crate', () => {
		expect(crateOf('/rustc/library/core/src/option.rs')).toBeUndefined();
	});
});

describe('byCrate', () => {
	it("adds up each crate's files, and leaves out files in none", () => {
		const measured = byCrate(
			report(
				['/w/crates/a/src/lib.rs', 10, 9],
				['/w/crates/a/src/b.rs', 10, 10],
				['/w/plugins/p/src/lib.rs', 4, 1],
				['/rustc/core.rs', 100, 0]
			)
		);

		expect([...measured]).toEqual([
			['crates/a', all(95)],
			['plugins/p', all(25)]
		]);
	});

	it('counts a crate with nothing to cover as covered', () => {
		expect(byCrate(report(['crates/empty/src/lib.rs', 0, 0])).get('crates/empty')).toEqual(all(100));
	});
});

describe('problems', () => {
	const measured = new Map([['crates/a', { lines: 90, functions: 95, regions: 80 }]]);

	it('passes a crate at or over its floor', () => {
		expect(problems(measured, { 'crates/a': { lines: 90, functions: 95, regions: 80 } })).toEqual([]);
	});

	it('names each metric under its floor', () => {
		expect(problems(measured, { 'crates/a': { lines: 91, functions: 95, regions: 80.5 } })).toEqual([
			'crates/a: lines 90.00% is under its floor of 91%',
			'crates/a: regions 80.00% is under its floor of 80.5%'
		]);
	});

	it('fails a crate with no floor, and a floor with no crate', () => {
		expect(problems(measured, { 'crates/gone': all(50) })).toEqual([
			'crates/a: no floor; run the ratchet and commit tools/coverage/floors.json',
			'crates/gone: has a floor but no Cargo.toml; remove it from tools/coverage/floors.json'
		]);
	});

	it("leaves the floor of a crate a partial report didn't measure", () => {
		expect(problems(measured, { 'crates/a': all(50), 'crates/locallibrary': all(50) })).toEqual([]);
	});
});

describe('ratcheted', () => {
	it('raises each floor to just under the measurement, never lowers one, keeps the unmeasured, and adds new crates in order', () => {
		const measured = new Map([
			['crates/z', { lines: 96.81, functions: 100, regions: 0.1 }],
			['crates/a', all(90)]
		]);

		const ratchetedFloors = ratcheted(measured, { 'crates/old': all(10), 'crates/a': all(95) });

		expect(ratchetedFloors).toEqual({
			'crates/a': all(95),
			'crates/old': all(10),
			'crates/z': { lines: 96.6, functions: 99.8, regions: 0 }
		});
		expect(Object.keys(ratchetedFloors)).toEqual(['crates/a', 'crates/old', 'crates/z']);
	});
});

describe('thresholds', () => {
	it("reads the coverage alias's --fail-under-* flags, and no other alias's", () => {
		const config = [
			'[alias]',
			'coverage = "llvm-cov nextest --fail-under-lines 95.1 --no-fail-fast --fail-under-regions 93.3"',
			'other = "llvm-cov --fail-under-functions 10"'
		].join('\n');

		expect(thresholds(config)).toEqual(
			new Map([
				['lines', 95.1],
				['regions', 93.3]
			])
		);
	});

	it('finds none with no coverage alias', () => {
		expect(thresholds('[alias]\nother = "llvm-cov --fail-under-lines 10"').size).toBe(0);
	});
});

describe('checkTotals', () => {
	it('passes totals at or over every threshold, and prints each', () => {
		expect(checkTotals(totals(101949), ciFloors)).toEqual({
			lines: [
				'lines 95.1106% >= floor 95.1% (101949 of 107190)',
				'functions 94.3045% >= floor 93.9% (16955 of 17979)',
				'regions 93.3341% >= floor 93.3% (225484 of 241588)'
			],
			ok: true
		});
	});

	it('fails a miss, and names the threshold and the number', () => {
		expect(checkTotals(totals(101935), ciFloors)).toEqual({
			lines: [
				'::error title=Coverage threshold::lines 95.0975% < floor 95.1% (101935 of 107190)',
				'functions 94.3045% >= floor 93.9% (16955 of 17979)',
				'regions 93.3341% >= floor 93.3% (225484 of 241588)'
			],
			ok: false
		});
	});

	it('adds up every export, and counts nothing to cover as 0%, as cargo-llvm-cov does', () => {
		const empty = { count: 0, covered: 0 };

		const exports: Totals = {
			data: [
				{ totals: { lines: { count: 10, covered: 9 }, functions: empty, regions: empty } },
				{ totals: { lines: { count: 10, covered: 10 }, functions: empty, regions: empty } }
			]
		};

		expect(checkTotals(exports, ciFloors)).toEqual({
			lines: [
				'::error title=Coverage threshold::lines 95.0000% < floor 95.1% (19 of 20)',
				'::error title=Coverage threshold::functions 0.0000% < floor 93.9% (0 of 0)',
				'::error title=Coverage threshold::regions 0.0000% < floor 93.3% (0 of 0)'
			],
			ok: false
		});
	});

	it('fails with no thresholds to check', () => {
		expect(checkTotals(totals(101949), new Map())).toEqual({
			lines: [`::error title=Coverage threshold::no --fail-under-* in .cargo/config.toml's coverage alias`],
			ok: false
		});
	});
});

describe('the commands', () => {
	const start = process.cwd();
	let dir: string;

	const floors = (values: Floors['floors']) =>
		writeFileSync(
			'tools/coverage/floors.json',
			`${JSON.stringify({ $schema: './floors.schema.json', floors: values }, null, '\t')}\n`
		);

	beforeEach(() => {
		dir = mkdtempSync(join(tmpdir(), 'coverage-'));
		process.chdir(dir);
		mkdirSync('tools/coverage', { recursive: true });
		writeFileSync('coverage.json', JSON.stringify(report(['crates/a/src/lib.rs', 10, 9])));
	});
	afterEach(() => {
		process.chdir(start);
		rmSync(dir, { recursive: true });
	});

	it('report says nothing of a run over every floor', () => {
		floors({ 'crates/a': all(90) });
		expect(run(['report', 'coverage.json'])).toEqual({ lines: [], ok: true });
	});

	it('report warns of a run under a floor, and still passes', () => {
		floors({ 'crates/a': all(95) });
		expect(run(['report', 'coverage.json'])).toEqual({
			lines: [
				'::warning title=Coverage floor::crates/a: lines 90.00% is under its floor of 95%',
				'::warning title=Coverage floor::crates/a: functions 90.00% is under its floor of 95%',
				'::warning title=Coverage floor::crates/a: regions 90.00% is under its floor of 95%'
			],
			ok: true
		});
	});

	it('ratchet writes the raised floors, and names each', () => {
		floors({ 'crates/a': all(50) });
		expect(run(['ratchet', 'coverage.json'])).toEqual({
			lines: [
				'crates/a: lines 50% to 89.8%',
				'crates/a: functions 50% to 89.8%',
				'crates/a: regions 50% to 89.8%',
				'wrote tools/coverage/floors.json'
			],
			ok: true
		});
		expect(JSON.parse(readFileSync('tools/coverage/floors.json', 'utf8'))).toEqual({
			$schema: './floors.schema.json',
			floors: { 'crates/a': all(89.8) }
		});
	});

	it("ratchet of one crate's report leaves the other floors as they were", () => {
		floors({ 'crates/a': { lines: 50, functions: 95, regions: 50 }, 'crates/b': all(70) });
		expect(run(['ratchet', 'coverage.json']).lines).toEqual([
			'crates/a: lines 50% to 89.8%',
			'crates/a: regions 50% to 89.8%',
			'wrote tools/coverage/floors.json'
		]);
		expect(JSON.parse(readFileSync('tools/coverage/floors.json', 'utf8'))).toEqual({
			$schema: './floors.schema.json',
			floors: { 'crates/a': { lines: 89.8, functions: 95, regions: 89.8 }, 'crates/b': all(70) }
		});
	});

	it('ratchet names the floors it adds for a new crate', () => {
		floors({});
		expect(run(['ratchet', 'coverage.json']).lines).toEqual([
			'crates/a: lines no floor to 89.8%',
			'crates/a: functions no floor to 89.8%',
			'crates/a: regions no floor to 89.8%',
			'wrote tools/coverage/floors.json'
		]);
	});

	it('ratchet says when it raised nothing', () => {
		floors({ 'crates/a': all(95) });
		expect(run(['ratchet', 'coverage.json'])).toEqual({
			lines: ['no floor raised', 'wrote tools/coverage/floors.json'],
			ok: true
		});
	});

	it.each([[[]], [['report']], [['check', 'coverage.json']], [['report', 'coverage.json', 'extra']]])(
		'%j prints how to use it',
		(args) => {
			expect(run(args)).toEqual({ lines: ['usage: cli.ts report|ratchet|totals <coverage.json>'], ok: false });
		}
	);

	describe('totals', () => {
		beforeEach(() => {
			mkdirSync('.cargo');
			writeFileSync('.cargo/config.toml', '[alias]\ncoverage = "llvm-cov nextest --fail-under-lines 95.1"\n');
		});

		it('checks the totals against the thresholds in .cargo/config.toml', () => {
			writeFileSync('totals.json', JSON.stringify(totals(101949)));
			expect(run(['totals', 'totals.json'])).toEqual({
				lines: ['lines 95.1106% >= floor 95.1% (101949 of 107190)'],
				ok: true
			});
		});

		it('prints the miss and exits 1 from the command line', () => {
			writeFileSync('totals.json', JSON.stringify(totals(101935)));

			const { status, stdout } = spawnSync(
				process.execPath,
				[join(import.meta.dirname, 'cli.ts'), 'totals', 'totals.json'],
				{ encoding: 'utf8' }
			);

			expect({ status, stdout }).toEqual({
				status: 1,
				stdout: '::error title=Coverage threshold::lines 95.0975% < floor 95.1% (101935 of 107190)\n'
			});
		});
	});
});
