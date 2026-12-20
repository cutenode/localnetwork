// Which cargo-fuzz targets a change reaches, so a pull request fuzzes and replays only those. Each
// target in fuzz/fuzz_targets/ starts with its paths, a `// paths: <glob>` line each (picomatch
// globs from the repository root, as ci.yml's filters have them): the target itself, its seeds and
// dictionary, and the code it fuzzes, named down to the modules where it goes through a big crate.
// Its `// coverage: <glob>` lines name the part its coverage is measured over (report.ts): the code it
// can reach, without the callers and shared models its paths name only so a change to them runs it.
// Its `// floor: lines <percent> regions <percent>` line is the least of that its corpus may cover
// before the fuzz-coverage job fails (report.ts).
// The tests, props and Markdown under those globs never count (EXCLUDED), and a change to what builds
// or runs every target counts for all of them (EVERY_TARGET).
//
//   node tools/fuzz/cli.ts select [<base>]   the targets the changes from <base> to HEAD reach, or every
//                                            target, separated by spaces
//   node tools/fuzz/cli.ts corpora <target>  the folders its fuzz-<target> alias reads, one a line
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { selected, selecting } from '../ci-filters.ts';
import type { Outcome } from '../outcome.ts';

const TARGETS = 'fuzz/fuzz_targets';

/**
 * What builds or runs every target on a pull request: their manifest and lockfile, the aliases, the
 * actions, this tool and the workflow with the fuzz jobs, as ci.yml's locallibrary_fuzz has them.
 */
export const EVERY_TARGET = [
	'fuzz/Cargo.toml',
	'fuzz/Cargo.lock',
	'.cargo/config.toml',
	'.github/actions/fuzz*/**',
	'.github/workflows/locallibrary-ci.yml',
	'tools/fuzz/**'
];

/** Left out of every target's paths, as ci.yml's locallibrary filters leave them out: the fixtures beside tests still count. */
export const EXCLUDED = ['!**/{tests,testing,test_util,screens,props}.rs', '!**/tests/**/*.rs', '!**/*.md'];

/** What a `// floor:` line holds: lines hide a match arm half run, which regions show. */
export const FLOORED = ['lines', 'regions'] as const;

/** The least share of its lines and regions a target's corpus may cover, in percent. */
export type Floor = Record<(typeof FLOORED)[number], number>;

/** A target's globs: the changes that run it, and the files its coverage is measured over; and its floor. */
export interface Target {
	paths: string[];
	coverage: string[];
	floor?: Floor;
}

const HEADER = /^\/\/ (paths|coverage): (\S+)$/;

const FLOOR = /^\/\/ floor: lines (\d+(?:\.\d+)?) regions (\d+(?:\.\d+)?)$/;

/** The globs of a target's leading `// paths:` and `// coverage:` lines, and its `// floor:` line. */
export function headerOf(source: string): Target {
	const paths: string[] = [];
	const coverage: string[] = [];
	let floor: Floor | undefined;

	for (const line of source.split('\n')) {
		const [, lines, regions] = FLOOR.exec(line) ?? [];

		if (regions !== undefined) {
			floor = { lines: Number(lines), regions: Number(regions) };
			continue;
		}

		const [, kind, glob] = HEADER.exec(line) ?? [];

		if (glob === undefined) {
			if (/^\/\/ (paths|coverage):/.test(line)) throw new Error(`not one glob: ${line}`);

			if (line.startsWith('// floor:')) throw new Error(`not \`// floor: lines <percent> regions <percent>\`: ${line}`);

			break;
		}

		(kind === 'paths' ? paths : coverage).push(glob);
	}

	return floor === undefined ? { paths, coverage } : { paths, coverage, floor };
}

/** Each target in `root`'s fuzz/fuzz_targets/, by name. */
export function readTargets(root: string): Map<string, Target> {
	const files = readdirSync(join(root, TARGETS))
		.filter((name) => name.endsWith('.rs'))
		.sort();

	return new Map(
		files.map((name) => [name.slice(0, -'.rs'.length), headerOf(readFileSync(join(root, TARGETS, name), 'utf8'))])
	);
}

/** The first of `files` that `globs` select, less what every target leaves out. */
const reached = (globs: string[], files: string[]) => selected([...globs, ...EXCLUDED], files);

/** The targets that one of `changed` reaches, or all of them when one changes what every target is built or run with. */
export function select(targets: Map<string, Target>, changed: string[]): string[] {
	if (selected(EVERY_TARGET, changed) !== undefined) return [...targets.keys()];

	return [...targets].flatMap(([name, { paths }]) => (reached(paths, changed) === undefined ? [] : [name]));
}

/**
 * What's wrong with the targets' headers, against the repository's `files`: a target with no paths, no
 * coverage or no floor, a glob that matches no file, or a measured file that a change to wouldn't run
 * the target for.
 */
export function problems(targets: Map<string, Target>, files: string[]): string[] {
	return [...targets].flatMap(([name, { paths, coverage, floor }]) => {
		const target = `${TARGETS}/${name}.rs`;

		if (paths.length === 0) return [`${target}: start it with \`// paths: <glob>\` lines for what it fuzzes`];

		// Its paths name shared code a change to should run it for, which it never reaches all of.
		if (coverage.length === 0) return [`${target}: name the code it can reach in \`// coverage: <glob>\` lines`];

		// Without one, a change that leaves the corpus short of what it reached only warns.
		if (floor === undefined)
			return [`${target}: hold its coverage with a \`// floor: lines <percent> regions <percent>\` line`];

		const unmatched = [...new Set([...paths, ...coverage])].flatMap((glob) =>
			reached([glob], files) === undefined ? [`${target}: \`${glob}\` matches no file`] : []
		);

		const measured = selecting([...coverage, ...EXCLUDED]);
		const watched = selecting([...paths, ...EXCLUDED]);

		const unwatched = files.flatMap((file) =>
			measured(file) && !watched(file)
				? [`${target}: \`${file}\` is measured, so its \`// paths:\` have to name it too`]
				: []
		);

		return [...unmatched, ...unwatched];
	});
}

/**
 * The folders `target`'s alias in .cargo/config.toml hands libFuzzer, the corpus and then the seeds,
 * so a coverage replay reads what fuzzing does. Every alias there is one string (cargo.rego).
 */
export function corpora(config: string, target: string): string[] {
	const alias = new RegExp(`^fuzz-${target} = "fuzz run ${target} ([^"]*?) --(?: |")`, 'm').exec(config)?.[1];

	if (alias === undefined) throw new Error(`.cargo/config.toml has no fuzz-${target} alias`);

	return alias.split(' ');
}

const changedFiles = (root: string, base: string) =>
	execFileSync('git', ['diff', '--name-only', base, 'HEAD'], { cwd: root, encoding: 'utf8' })
		.split('\n')
		.filter(Boolean);

/** Runs a command from `root` and gives the lines to print and whether it passed. */
export function run([command, argument, ...extra]: string[], root = '.'): Outcome {
	if (command === 'select' && extra.length === 0) {
		const targets = readTargets(root);
		const chosen = argument === undefined ? [...targets.keys()] : select(targets, changedFiles(root, argument));

		return { lines: [chosen.join(' ')], ok: true };
	}

	if (command === 'corpora' && argument !== undefined && extra.length === 0) {
		return { lines: corpora(readFileSync(join(root, '.cargo/config.toml'), 'utf8'), argument), ok: true };
	}

	return { lines: ['usage: cli.ts select [<base>] | corpora <target>'], ok: false };
}
