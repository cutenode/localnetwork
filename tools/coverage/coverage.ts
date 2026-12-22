// Per-crate coverage floors for the Rust workspace, beside the workspace-wide thresholds in
// .cargo/config.toml: a small crate can lose most of its coverage while the workspace's total holds.
// They're a report, not a gate: main's merges move them, so a pull request is held to the coverage
// of the lines it changes instead (`patch`, which patch.ts says more of).
//
//   node tools/coverage/cli.ts report <coverage.json>   warns of a crate under its floor, or with none
//   node tools/coverage/cli.ts ratchet <coverage.json>  raises the floors of the crates the run measured to
//                                                       just under its numbers, keeps the rest, and
//                                                       prints each floor it raised
//   node tools/coverage/cli.ts patch <lcov.info> ...    the lines the branch changes, against patch.json
//   node tools/coverage/cli.ts changed <project> ...    runs the tests the branch's changes reach, under
//                                                       coverage, and checks `patch` on what they cover
//   node tools/coverage/cli.ts totals <coverage.json>   the workspace's totals against the thresholds in
//                                                       .cargo/config.toml, failing on a miss
//
// <coverage.json> is cargo-llvm-cov's JSON summary (`cargo coverage --json --summary-only`), which
// locallibrary-ci.yml's coverage and Hegel coverage jobs write. A crate is the folder of its manifest: apps/<name>,
// crates/<name>, plugins/<name> or vendor/<name>. Floors are in tools/coverage/floors.json.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import type { Outcome } from '../outcome.ts';
import { changed } from './changed.ts';
import { patch } from './patch.ts';

export const METRICS = ['lines', 'functions', 'regions'] as const;

export type Metric = (typeof METRICS)[number];

export type Percents = Record<Metric, number>;

type Count = { count: number; covered: number };

/** The part of cargo-llvm-cov's JSON summary this reads. */
export type Report = { data: { files: { filename: string; summary: Record<Metric, Count> }[] }[] };

export type Floors = { $schema: string; floors: Record<string, Percents> };

const FLOORS = 'tools/coverage/floors.json';

const CONFIG = '.cargo/config.toml';

// How far under a run's percentage `ratchet` sets a floor: llvm-cov's counts move a little between
// runs of the same code (a child process killed while it writes its profile).
const MARGIN = 0.2;

/** The crate a file belongs to, from its path: `<area>/<name>` for the areas the workspace has. */
export function crateOf(filename: string): string | undefined {
	return /(?:^|\/)((?:apps|crates|plugins|vendor)\/[^/]+)\//.exec(filename)?.[1];
}

/** Each crate's percentage of lines, functions and regions covered. */
export function byCrate(report: Report): Map<string, Percents> {
	const totals = new Map<string, Record<Metric, Count>>();

	for (const { filename, summary } of report.data.flatMap((export_) => export_.files)) {
		const crate = crateOf(filename);

		if (crate === undefined) continue;

		const total = totals.get(crate) ?? {
			lines: { count: 0, covered: 0 },
			functions: { count: 0, covered: 0 },
			regions: { count: 0, covered: 0 }
		};

		for (const metric of METRICS) {
			total[metric].count += summary[metric].count;
			total[metric].covered += summary[metric].covered;
		}

		totals.set(crate, total);
	}

	const percent = ({ count, covered }: Count) => (count === 0 ? 100 : (100 * covered) / count);

	return new Map(
		[...totals].map(([crate, total]) => [
			crate,
			{ lines: percent(total.lines), functions: percent(total.functions), regions: percent(total.regions) }
		])
	);
}

/** What's wrong with `measured` against `floors`: a crate under one, one with no floor, or a floor for a crate that's gone. */
export function problems(measured: Map<string, Percents>, floors: Floors['floors']): string[] {
	const found: string[] = [];

	for (const [crate, percents] of measured) {
		const floor = floors[crate];

		if (floor === undefined) {
			found.push(`${crate}: no floor; run the ratchet and commit tools/coverage/floors.json`);
			continue;
		}

		for (const metric of METRICS) {
			if (percents[metric] < floor[metric]) {
				found.push(`${crate}: ${metric} ${percents[metric].toFixed(2)}% is under its floor of ${floor[metric]}%`);
			}
		}
	}

	// A report of some crates leaves the others' floors as they are, as the ratchet does: only a crate
	// that's gone from the workspace should lose its floor.
	for (const crate of Object.keys(floors)) {
		const gone = !measured.has(crate) && !existsSync(`${crate}/Cargo.toml`);

		if (gone) found.push(`${crate}: has a floor but no Cargo.toml; remove it from ${FLOORS}`);
	}

	return found;
}

/**
 * `floors` with each measured crate's raised to just under what was measured, and one for each new
 * crate: never lowered. A report of some crates (`cargo llvm-cov nextest -p <crate>`) leaves the
 * others' floors as they were.
 */
export function ratcheted(measured: Map<string, Percents>, floors: Floors['floors']): Floors['floors'] {
	const under = (value: number) => Math.max(0, Math.floor((value - MARGIN) * 10) / 10);

	const raisedFloors = [...measured].map(([crate, percents]): [string, Percents] => {
		const floor = floors[crate];
		const raised = (metric: Metric) => Math.max(floor?.[metric] ?? 0, under(percents[metric]));

		return [crate, { lines: raised('lines'), functions: raised('functions'), regions: raised('regions') }];
	});

	const merged = { ...floors, ...Object.fromEntries(raisedFloors) };

	return Object.fromEntries(Object.entries(merged).sort(([a], [b]) => a.localeCompare(b)));
}

/** One line for each floor `ratcheted` raised or added, as `<crate>: <metric> <old> to <new>`. */
function raises(before: Floors['floors'], after: Floors['floors']): string[] {
	return Object.entries(after).flatMap(([crate, percents]) =>
		METRICS.flatMap((metric) => {
			const old = before[crate]?.[metric];

			if (percents[metric] === old) return [];

			return [`${crate}: ${metric} ${old === undefined ? 'no floor' : `${old}%`} to ${percents[metric]}%`];
		})
	);
}

// SAFETY: the report is cargo-llvm-cov's own JSON export, and floors.json follows floors.schema.json
// (tools/schemas/schemas.test.ts checks it).
const readJson = <T>(path: string) => JSON.parse(readFileSync(path, 'utf8')) as T;

/** The part of cargo-llvm-cov's JSON summary `totals` reads. */
export type Totals = { data: { totals: Record<Metric, Count> }[] };

/** The workspace-wide thresholds: the `--fail-under-*` flags of the `coverage` alias in .cargo/config.toml. */
export function thresholds(config: string): Map<Metric, number> {
	const alias = /^coverage = "(.*)"$/m.exec(config)?.[1] ?? '';

	return new Map(
		[...alias.matchAll(/--fail-under-(lines|functions|regions) (\S+)/g)].map(([, metric, floor]) => [
			// SAFETY: the pattern only matches a metric's name.
			metric as Metric,
			Number(floor)
		])
	);
}

/**
 * The totals against the thresholds, one line each, and an error for each miss. cargo-llvm-cov exits 1
 * under a threshold without saying which, so this names it.
 */
export function checkTotals(report: Totals, floors: Map<Metric, number>): Outcome {
	if (floors.size === 0) {
		return { lines: [`::error title=Coverage threshold::no --fail-under-* in ${CONFIG}'s coverage alias`], ok: false };
	}

	const checked = [...floors].map(([metric, floor]) => {
		const count = report.data.reduce((sum, { totals }) => sum + totals[metric].count, 0);
		const covered = report.data.reduce((sum, { totals }) => sum + totals[metric].covered, 0);
		// As cargo-llvm-cov reckons it (get_coverage_percent in its src/json.rs): nothing to cover is 0%.
		const percent = count === 0 ? 0 : (100 * covered) / count;
		const missed = percent < floor;
		const comparison = `${metric} ${percent.toFixed(4)}% ${missed ? '<' : '>='} floor ${floor}% (${covered} of ${count})`;

		return { line: missed ? `::error title=Coverage threshold::${comparison}` : comparison, missed };
	});

	return { lines: checked.map(({ line }) => line), ok: !checked.some(({ missed }) => missed) };
}

/** Runs a command and gives the lines to print and whether it passed. */
export function run(args: string[]): Outcome {
	const [command, report, ...extra] = args;

	if (command === 'patch') return patch(args.slice(1));

	if (command === 'changed') return changed(args.slice(1));

	const known = command === 'report' || command === 'ratchet' || command === 'totals';

	if (report === undefined || extra.length > 0 || !known) {
		return { lines: ['usage: cli.ts report|ratchet|totals <coverage.json>'], ok: false };
	}

	if (command === 'totals') return checkTotals(readJson<Totals>(report), thresholds(readFileSync(CONFIG, 'utf8')));

	const measured = byCrate(readJson<Report>(report));
	const floors = readJson<Floors>(FLOORS);

	if (command === 'ratchet') {
		const raised = ratcheted(measured, floors.floors);
		const changes = raises(floors.floors, raised);

		writeFileSync(FLOORS, `${JSON.stringify({ ...floors, floors: raised }, null, '\t')}\n`);

		return { lines: [...(changes.length > 0 ? changes : ['no floor raised']), `wrote ${FLOORS}`], ok: true };
	}

	return { lines: problems(measured, floors.floors).map((problem) => `::warning title=Coverage floor::${problem}`), ok: true };
}
