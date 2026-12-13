/**
 * Takes out of the coverage shards' blob reports (`vitest run --shard=<k>/<n> --reporter=blob`) each copy of a file
 * that its shard never ran, when another shard did, before `vitest run --merge-reports --coverage` merges them.
 * A shard adds every file in coverage's `include` that none of its tests loaded, transformed as the first project (the
 * server one) would. A component only the browser projects load maps to other statements that way, and the merge
 * kept both maps, so it counted them twice: 26,103 statements at 99.04% where the unsharded run had 25,955 at 99.49%
 * (LOC-1233). A file no shard ran keeps its copies, as the unsharded run lists it.
 *
 *   node scripts/shard-coverage.ts <blob dir>
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse, stringify } from 'flatted';

/** The hit counts of a file's coverage that say whether it ran: istanbul's statements and functions. */
type FileCoverage = { s: Record<string, number>; f: Record<string, number> };

/** A shard's coverage, by file path. */
export type ShardCoverage = Record<string, FileCoverage>;

const ran = ({ s, f }: FileCoverage) => [...Object.values(s), ...Object.values(f)].some((hits) => hits > 0);

/** Each shard's coverage without the files it never ran that another shard did. */
export function dropUnrun(shards: ShardCoverage[]): ShardCoverage[] {
	const ranSomewhere = new Set(
		shards.flatMap((shard) => Object.entries(shard).flatMap(([path, file]) => (ran(file) ? [path] : [])))
	);

	return shards.map((shard) =>
		Object.fromEntries(Object.entries(shard).filter(([path, file]) => ran(file) || !ranSomewhere.has(path)))
	);
}

/** A blob report: [version, files, errors, coverage, ...the rest], which flatted encodes. */
type Blob = [string, unknown, unknown, ShardCoverage, ...unknown[]];

/** Rewrites the blob reports in `dir`. */
export function dropUnrunInBlobs(dir: string): void {
	const reports = readdirSync(dir)
		.filter((name) => name.endsWith('.json'))
		.map((name) => {
			const path = join(dir, name);

			// SAFETY: the folder holds Vitest's blob reports, which the merge reads after this.
			return { path, blob: parse(readFileSync(path, 'utf8')) as Blob };
		});

	const kept = dropUnrun(reports.map(({ blob }) => blob[3]));

	for (const [index, { path, blob }] of reports.entries()) {
		const [version, files, errors, coverage, ...rest] = blob;
		const shard = kept[index] ?? coverage;

		writeFileSync(path, stringify([version, files, errors, shard, ...rest]));
		console.log(`${path}: dropped ${Object.keys(coverage).length - Object.keys(shard).length} files it never ran`);
	}
}

if (import.meta.main) dropUnrunInBlobs(process.argv[2] ?? '.vitest/blob');
