// The share of the lines a branch adds or changes that an lcov report covers, held to
// tools/coverage/patch.json. .github/actions/patch-coverage runs it in CI, and a laptop runs the same
// command, so both give the same answer:
//
//   node tools/coverage/cli.ts patch <lcov.info> [--root <dir>] [--base <ref>] [--markdown <file>]
//
// Run from the repository's root. <lcov.info> is absolute, or relative to --root, the folder its
// relative paths start from (the project's own, `.` by default). The diff is from where the branch left
// --base (origin/main by default; CI gives HEAD^1, the base its merge commit sits on) to the working
// tree, so staged and unstaged edits count and untracked files don't. A changed line counts only when
// the report measures it, so tests, configs and code compiled only for another platform drop out, and
// so do the files patch.json's `exclude` globs match. --markdown also writes the report as Markdown,
// for CI's run summary.
//
// It counts as diff-cover 11 did before it (LOC-1684): a line's hits are its DA lines' sum; a line with
// only branch data counts as missed while any of its branches is; a function's line with no DA takes
// the function's hits; and the total is truncated to a whole percent before it's held to the share.
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { matchesGlob, relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import type { Outcome } from '../outcome.ts';

const USAGE = 'usage: cli.ts patch <lcov.info> [--root <dir>] [--base <ref>] [--markdown <file>]';

type Patch = { lines_percent: number; exclude: string[] };

/** Each file's hit count by line. */
export type Lines = Map<string, Map<number, number>>;

/** One changed file's measured lines and the ones no test ran. */
export type FileResult = { path: string; measured: number; missing: number[] };

const git = (...args: string[]) => spawnSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 28 });

export const slashed = (path: string) => path.split(sep).join('/');

/** The lines each file's diff adds, from `git diff -U0` output. */
export function addedLines(diff: string): Map<string, number[]> {
	const added = new Map<string, number[]>();
	let lines: number[] | undefined;

	for (const line of diff.split('\n')) {
		if (line.startsWith('+++ ')) {
			// A deleted file's new side is /dev/null.
			lines = line.startsWith('+++ b/') ? [] : undefined;

			if (lines !== undefined) added.set(line.slice('+++ b/'.length), lines);

			continue;
		}

		const hunk = /^@@ -\S+ \+(\d+)(?:,(\d+))? @@/.exec(line);

		if (hunk === null || lines === undefined) continue;

		// `+<start>` alone is one line.
		const count = hunk[2] === undefined ? 1 : Number(hunk[2]);

		for (let offset = 0; offset < count; offset++) lines.push(Number(hunk[1]) + offset);
	}

	return added;
}

/** Each source's hit count by line, its paths relative to the working directory, its relative ones read from `root`. */
export function lcovLines(lcov: string, root: string): Lines {
	const files: Lines = new Map();
	let hits = new Map<number, number>();
	let branches = new Map<number, { total: number; hit: number; runs: number }>();
	let functions = new Map<string, { line: number; hits: number }>();

	for (const record of lcov.split('\n')) {
		const [directive = '', content = ''] = record.trim().split(/:(.*)/s);
		const fields = content.split(',');

		if (directive === 'SF') {
			const path = slashed(relative(process.cwd(), resolve(root, content)));

			hits = files.get(path) ?? new Map();
			files.set(path, hits);
		} else if (directive === 'DA') {
			const line = Number(fields[0]);

			hits.set(line, (hits.get(line) ?? 0) + Number(fields[1]));
		} else if (directive === 'BRDA') {
			const line = Number(fields[0]);
			const runs = fields[3] === '-' ? 0 : Number(fields[3]);
			const branch = branches.get(line) ?? { total: 0, hit: 0, runs: 0 };

			branches.set(line, { total: branch.total + 1, hit: branch.hit + (runs > 0 ? 1 : 0), runs: branch.runs + runs });
		} else if (directive === 'FN') {
			// FN:<line>,<name> or FN:<line>,<end line>,<name>.
			functions.set(fields.slice(-1).join(''),{ line: Number(fields[0]), hits: 0 });
		} else if (directive === 'FNDA') {
			const name = fields.slice(1).join(',');
			const fn = functions.get(name);

			if (fn !== undefined) fn.hits = Number(fields[0]);
		} else if (directive === 'end_of_record') {
			for (const [line, { total, hit, runs }] of branches) {
				const isPartial = hit < total;

				if (!hits.has(line)) hits.set(line, isPartial ? 0 : runs);
				else if (hits.get(line) === 0 && runs > 0) hits.set(line, runs);
			}

			for (const { line, hits: count } of functions.values()) if (!hits.has(line)) hits.set(line, count);

			branches = new Map();
			functions = new Map();
		}
	}

	return files;
}

/** The changed lines `lines` measures in each file, and which of them no test ran, by path ignoring case, as diff-cover listed them. */
export const results = (added: Map<string, number[]>, lines: Lines, exclude: string[]): FileResult[] =>
	[...added]
		.filter(([path]) => !exclude.some((glob) => matchesGlob(path, glob)))
		.flatMap(([path, changed]) => {
			const hits = lines.get(path);
			const measured = changed.filter((line) => hits?.has(line)).sort((a, b) => a - b);

			return measured.length === 0
				? []
				: [{ path, measured: measured.length, missing: measured.filter((line) => hits?.get(line) === 0) }];
		})
		.sort((a, b) => (a.path.toLowerCase() < b.path.toLowerCase() ? -1 : 1));

const totals = (files: FileResult[]) => ({
	total: files.reduce((sum, { measured }) => sum + measured, 0),
	missing: files.reduce((sum, file) => sum + file.missing.length, 0)
});

/** The share of the measured lines the tests ran, truncated to a whole percent; 100 with none measured. */
export const percent = (files: FileResult[]) => {
	const { total, missing } = totals(files);

	return total === 0 ? 100 : Math.trunc(((total - missing) / total) * 100);
};

/** Ascending line numbers with each run of consecutive ones as `first-last`: `1,3-5`. */
export const ranges = (lines: number[]) =>
	lines
		.reduce<[number, number][]>((runs, line) => {
			const last = runs.at(-1);

			if (last !== undefined && last[1] === line - 1) last[1] = line;
			else runs.push([line, line]);

			return runs;
		}, [])
		.map(([first, end]) => (first === end ? `${first}` : `${first}-${end}`))
		.join(',');

// diff-cover kept a path's dots from being read as links.
const name = (path: string) => path.replaceAll('.', '&#46;');

const plural = (count: number) => `${count} ${count === 1 ? 'line' : 'lines'}`;

const share = ({ measured, missing }: FileResult) => 100 - (missing.length / measured) * 100;

/**
 * The report in diff-cover's Markdown layout, which CI's run summary and the pull request's Artifacts tab
 * show, with each missed line in its source, which `source` reads by path.
 */
export function markdown(base: string, files: FileResult[], source = (path: string) => readFileSync(path, 'utf8')): string {
	if (files.length === 0)
		return `# Diff Coverage\n## Diff: ${base}...HEAD, staged and unstaged changes\n\nNo lines with coverage information in this diff.\n\n`;

	const { total, missing } = totals(files);

	const rows = files.map((file) =>
		file.missing.length === 0
			? `- ${name(file.path)} (100%)`
			: `- ${name(file.path)} (${share(file).toFixed(1)}%): Missing lines ${ranges(file.missing)}`
	);

	return [
		'# Diff Coverage',
		`## Diff: ${base}...HEAD, staged and unstaged changes`,
		'',
		...rows,
		'',
		'## Summary',
		'',
		`- **Total**: ${plural(total)}`,
		`- **Missing**: ${plural(missing)}`,
		`- **Coverage**: ${percent(files)}%`,
		'',
		'',
		...files.flatMap((file) => (file.missing.length === 0 ? [] : snippets(file, source(file.path))))
	].join('\n');
}

// The lines shown on each side of a missed one.
const CONTEXT = 4;

/** `file`'s missed lines in their source `text`, a code block per stretch, with `!` before each missed line. */
function snippets({ path, missing }: FileResult, text: string): string[] {
	// Without the empty line after the last newline.
	const source = text.replace(/\n$/, '').split('\n');

	const windows = missing.reduce<[number, number][]>((runs, line) => {
		const [first, end] = [Math.max(1, line - CONTEXT), Math.min(source.length, line + CONTEXT)];
		const last = runs.at(-1);

		if (last !== undefined && first <= last[1] + 1) last[1] = end;
		else runs.push([first, end]);

		return runs;
	}, []);

	return [
		`## ${name(path)}`,
		'',
		...windows.flatMap(([first, end]) => {
			const width = `${end}`.length;

			const lines = source
				.slice(first - 1, end)
				.map((line, index) => `${missing.includes(first + index) ? '!' : ' '} ${`${first + index}`.padStart(width)} ${line}`);

			return ['```', ...lines, '```', '', '---', ''];
		})
	];
}

/** Why there's no diff from `base`. */
export const missingBase = (base: string) => `patch compares with ${base}, which this checkout doesn't have`;

/** The commit where the branch left `base`; undefined when this checkout doesn't have `base`. */
export function mergeBase(base: string): string | undefined {
	const left = git('merge-base', base, 'HEAD');

	return left.status === 0 ? left.stdout.trim() : undefined;
}

/**
 * The lines each file's diff adds, from where the branch left `base` to the working tree, which takes in
 * staged and unstaged edits; undefined when this checkout doesn't have `base`.
 */
export function branchLines(base: string): Map<string, number[]> | undefined {
	const left = mergeBase(base);

	return left === undefined ? undefined : linesSince(left);
}

/** The lines each file's diff adds from the commit `left` to the working tree, staged and unstaged edits included. */
export function linesSince(left: string): Map<string, number[]> {
	// The prefixes, renames and unquoted paths are set here so a user's git config can't change what's parsed.
	const diff = git(
		'-c',
		'core.quotePath=false',
		'diff',
		'--no-color',
		'--no-ext-diff',
		'--find-renames',
		'--src-prefix=a/',
		'--dst-prefix=b/',
		'-U0',
		left
	);

	return addedLines(diff.stdout);
}

/** Holds the lines the branch changes to patch.json's share of the report `args` names, and says whether they pass. */
export function patch(args: string[]): Outcome {
	let parsed;

	try {
		parsed = parseArgs({
			args,
			options: {
				root: { type: 'string', default: '.' },
				base: { type: 'string', default: 'origin/main' },
				markdown: { type: 'string' }
			},
			allowPositionals: true
		});
	} catch (error) {
		// SAFETY: parseArgs throws a TypeError for what it can't parse.
		return { lines: [(error as TypeError).message, USAGE], ok: false };
	}

	const {
		positionals: [report, ...extra],
		values: { root, base, markdown: out }
	} = parsed;

	if (report === undefined || extra.length > 0) return { lines: [USAGE], ok: false };

	// SAFETY: patch.json follows patch.schema.json (tools/schemas/schemas.test.ts checks it).
	const { lines_percent, exclude } = JSON.parse(readFileSync('tools/coverage/patch.json', 'utf8')) as Patch;
	const added = branchLines(base);

	if (added === undefined) return { lines: [missingBase(base)], ok: false };

	const files = results(added, lcovLines(readFileSync(resolve(root, report), 'utf8'), root), exclude);
	const text = markdown(base, files);

	if (out !== undefined) writeFileSync(out, text);

	const got = percent(files);
	const ok = got >= lines_percent;

	const verdict = ok ? [] : ['', `patch: ${got}% of the changed lines ran, under patch.json's ${lines_percent}%`];

	return { lines: [...text.trimEnd().split('\n'), ...verdict], ok };
}
