// Each fuzz target's coverage from replaying its corpus (`cargo fuzz coverage`), as a share of the
// code its header names (`// coverage:`, see targets.ts): the rest of what the target links, the
// standard library and the crates it's built on, says nothing about what it fuzzes, nor does the rest
// of a file it runs one function of. Against main's last weekly numbers, a drop is a warning
// (compare.ts): a target's corpus is what a week of fuzzing kept. Falling below the floor its header
// sets (`// floor:`) fails, since the seeds and kept corpus should never reach less than that.
//
//   node tools/fuzz/cli.ts report <exports> <last.json> <out>
//       reads <exports>/<target>.json, each `llvm-cov export -summary-only` of a target's replay, and
//       <last.json> when there is one; writes <out>/coverage.json (the numbers the next run compares
//       with), <out>/coverage.md (the table, and the drops and floors under it) and <out>/drops.md
//       (a line for each target that fell, empty when none did), and prints a warning for each drop
//       and an error for each target below its floor, which fails
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { selecting } from '../ci-filters.ts';
import { METRICS, type Metric, type Percents, type Report } from '../coverage/coverage.ts';
import type { Outcome } from '../outcome.ts';
import { drops, type Numbers, table, warning } from './compare.ts';
import { EXCLUDED, FLOORED, readTargets, type Target } from './targets.ts';

/** The share of the files under `root` that `globs` select, out of a target's export. */
export function measure(exported: Report, globs: string[], root: string): Percents {
	const counts: Record<Metric, { count: number; covered: number }> = {
		lines: { count: 0, covered: 0 },
		functions: { count: 0, covered: 0 },
		regions: { count: 0, covered: 0 }
	};

	const measured = selecting([...globs, ...EXCLUDED]);

	for (const { filename, summary } of exported.data.flatMap((export_) => export_.files)) {
		if (!measured(relative(root, filename))) continue;

		for (const metric of METRICS) {
			counts[metric].count += summary[metric].count;
			counts[metric].covered += summary[metric].covered;
		}
	}

	// A target none of whose files were built has nothing to show, which 0% makes plain.
	const percent = (metric: Metric) => {
		const { count, covered } = counts[metric];

		return count === 0 ? 0 : Math.round((10000 * covered) / count) / 100;
	};

	return { lines: percent('lines'), functions: percent('functions'), regions: percent('regions') };
}

/** Each target of `now` below the floor its header sets, as a line saying how far. */
function belowFloors(now: Record<string, Percents>, targets: Map<string, Target>): string[] {
	return Object.entries(now).flatMap(([target, percents]) => {
		const floor = targets.get(target)?.floor;

		if (floor === undefined) return [];

		const under = FLOORED.filter((metric) => percents[metric] < floor[metric]);

		if (under.length === 0) return [];

		return [
			`${target}: ${under.map((metric) => `${metric} ${percents[metric]}% (floor ${floor[metric]}%)`).join(', ')}`
		];
	});
}

/** The GitHub error for a line of `belowFloors`. */
const error = (line: string) => `::error title=Fuzz coverage below its floor::${line}`;

/** What the table says it shows, and what it compares with. */
const intro = (last: Numbers<Metric> | undefined) =>
	"Each target's corpus replayed, as a share of the code its header names (`// coverage:`)" +
	(last === undefined ? '. No weekly numbers from main to compare with.' : ", in points since main's last weekly run.");

// SAFETY: the exports are llvm-cov's own JSON, and the numbers are what an earlier run of this wrote.
const readJson = <T>(path: string) => JSON.parse(readFileSync(path, 'utf8')) as T;

/** Measures every export in `exports` over what its target's header in `root` names, and writes `out`'s files. */
export function report(exports: string, lastPath: string, out: string, root: string): Outcome {
	const targets = readTargets(root);
	const last = existsSync(lastPath) ? readJson<Numbers<Metric>>(lastPath) : undefined;

	const measured = readdirSync(exports)
		.filter((name) => name.endsWith('.json'))
		.sort()
		.map((name): [string, Percents] => {
			const target = name.slice(0, -'.json'.length);
			const header = targets.get(target);

			if (header === undefined) throw new Error(`${name}: no target ${target} in fuzz/fuzz_targets/`);

			return [target, measure(readJson<Report>(join(exports, name)), header.coverage, resolve(root))];
		});

	const now = Object.fromEntries(measured);
	const fell = last === undefined ? [] : drops(METRICS, now, last);
	// No weekly numbers means no weekly corpus either (a pull request fetches both or neither), so the
	// replay is of the seeds alone, which the floors aren't set for.
	const under = last === undefined ? [] : belowFloors(now, targets);

	const listed = fell.map((line) => `- ${line}`);
	const warned = listed.length === 0 ? [] : ['', "Dropped since main's last weekly run:", '', ...listed];

	const failed =
		under.length === 0
			? []
			: ['', 'Below its floor (`// floor:`), which fails the job:', '', ...under.map((line) => `- ${line}`)];

	mkdirSync(out, { recursive: true });
	writeFileSync(join(out, 'coverage.json'), `${JSON.stringify(now, null, '\t')}\n`);
	writeFileSync(
		join(out, 'coverage.md'),
		`${[...table(METRICS, now, last, intro(last)), ...warned, ...failed].join('\n')}\n`
	);
	writeFileSync(join(out, 'drops.md'), listed.map((line) => `${line}\n`).join(''));

	return { lines: [...fell.map(warning), ...under.map(error)], ok: under.length === 0 };
}

/** Runs a command from `root` and gives the lines to print and whether it passed. */
export function run([command, exports, last, out, ...extra]: string[], root = '.'): Outcome {
	if (command !== 'report' || out === undefined || extra.length > 0) {
		return { lines: ['usage: cli.ts report <exports> <last.json> <out>'], ok: false };
	}

	return report(exports, last, out, root);
}
