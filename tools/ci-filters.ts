// ci.yml's paths filters (its `changes` job), and the files they select, as dorny/paths-filter's
// some-with-excludes reads them. That's an action only, so this is the one local copy: verify, the
// budgets, fuzz, the queue's pass keys and the queue's tests all match files through it.
import { readFileSync } from 'node:fs';
import picomatch from 'picomatch';
import { parse } from 'yaml';

/** A filter's pattern: a glob, or a glob for files changed only in some ways (`added|deleted: '<glob>'`). */
export type Pattern = string | Record<string, string>;

/** A filter's entry, as ci.yml writes it: a pattern, or another filter's list. */
export type Entry = Pattern | Entry[];

/** Each of ci.yml's paths filters, by name, as written. */
export function ciFilters(): Record<string, Entry[]> {
	// SAFETY: ci.yml is the repository's own workflow, and tools/policy/workflows.rego checks its shape.
	const workflow = parse(readFileSync('.github/workflows/ci.yml', 'utf8')) as {
		jobs: { changes: { steps: { id?: string; with: { filters: string } }[] } };
	};

	const filters = workflow.jobs.changes.steps.flatMap((step) => (step.id === 'filter' ? [step.with.filters] : []));

	// SAFETY: the filter step's `filters` is a YAML map of filter names to lists of entries.
	return parse(filters.join('\n')) as Record<string, Entry[]>;
}

const flatten = (entries: Entry[]): Pattern[] =>
	entries.flatMap((entry) => (Array.isArray(entry) ? flatten(entry) : [entry]));

/** The patterns ci.yml's `changes` job gives `filter`, the filters it's made of taken in. */
export function filterPaths(filter: string): Pattern[] {
	const entries = ciFilters()[filter];

	if (entries === undefined) throw new Error(`ci.yml has no ${filter} paths filter`);

	return flatten(entries);
}

/**
 * Whether `entries` select a file: a glob matches it, or a changed-in-some-ways glob does and the file
 * changed in one of those ways, and none of the `!` globs match it. With no `status`, as for a file
 * of a tree rather than a change, any way counts. Compiled once, for many files.
 */
export function selecting(entries: Entry[]): (file: string, status?: string) => boolean {
	const patterns = flatten(entries);
	const glob = (globs: string[]) => picomatch(globs, { dot: true });
	const globs = patterns.flatMap((pattern) => (pattern instanceof Object ? [] : [pattern]));
	const include = glob(globs.filter((each) => !each.startsWith('!')));
	const exclude = glob(globs.flatMap((each) => (each.startsWith('!') ? [each.slice(1)] : [])));

	const changedSo = patterns.flatMap((pattern) =>
		pattern instanceof Object
			? Object.entries(pattern).map(([statuses, each]) => ({ statuses: statuses.split('|'), matches: glob([each]) }))
			: []
	);

	const isChangedSo = (file: string, status?: string) =>
		changedSo.some(({ statuses, matches }) => (status === undefined || statuses.includes(status)) && matches(file));

	return (file, status) => (include(file) || isChangedSo(file, status)) && !exclude(file);
}

/** The first of `files` that `entries` select (see [`selecting`]). */
export function selected(entries: Entry[], files: string[]): string | undefined {
	const selects = selecting(entries);

	return files.find((file) => selects(file));
}
