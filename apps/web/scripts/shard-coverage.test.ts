import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse, stringify } from 'flatted';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { dropUnrun, dropUnrunInBlobs, type ShardCoverage } from './shard-coverage.ts';

// A browser test's map of a component, and the server transform's map of the same file in a shard that never loaded it.
const browserRan = { s: { 0: 1, 1: 0 }, f: { 0: 0 } };

const serverUnrun = { s: { 0: 0, 1: 0, 2: 0 }, f: { 0: 0, 1: 0 } };

const neverRun = { s: { 0: 0 }, f: {} };

const onlyFunctionsRan = { s: {}, f: { 0: 1 } };

describe('dropUnrun', () => {
	it("drops a shard's copy of a file it never ran when another shard ran it", () => {
		expect(dropUnrun([{ 'Nav.svelte': browserRan }, { 'Nav.svelte': serverUnrun }])).toEqual([
			{ 'Nav.svelte': browserRan },
			{}
		]);
	});

	it('keeps every copy of a file no shard ran, as an unsharded run lists it', () => {
		expect(dropUnrun([{ 'unused.ts': neverRun }, { 'unused.ts': serverUnrun }])).toEqual([
			{ 'unused.ts': neverRun },
			{ 'unused.ts': serverUnrun }
		]);
	});

	it('keeps every copy that ran, by its statements or its functions alone', () => {
		const shards: ShardCoverage[] = [{ 'a.ts': browserRan }, { 'a.ts': onlyFunctionsRan, 'b.ts': neverRun }];

		expect(dropUnrun(shards)).toEqual(shards);
	});
});

describe('dropUnrunInBlobs', () => {
	let dir = '';

	beforeEach(() => {
		dir = mkdtempSync(join(tmpdir(), 'shard-coverage-'));
	});

	afterEach(() => rmSync(dir, { recursive: true, force: true }));

	it("rewrites each blob's coverage and keeps the rest of it", () => {
		const files = [{ filepath: 'Nav.svelte' }];

		writeFileSync(join(dir, 'blob-1-2.json'), stringify(['5.0.5', files, [], { 'Nav.svelte': browserRan }, 12, {}]));
		writeFileSync(join(dir, 'blob-2-2.json'), stringify(['5.0.5', [], [], { 'Nav.svelte': serverUnrun }, 3, {}]));
		writeFileSync(join(dir, 'notes.txt'), 'not a blob');

		dropUnrunInBlobs(dir);

		expect(parse(readFileSync(join(dir, 'blob-1-2.json'), 'utf8'))).toEqual([
			'5.0.5',
			files,
			[],
			{ 'Nav.svelte': browserRan },
			12,
			{}
		]);
		expect(parse(readFileSync(join(dir, 'blob-2-2.json'), 'utf8'))).toEqual(['5.0.5', [], [], {}, 3, {}]);
		expect(readFileSync(join(dir, 'notes.txt'), 'utf8')).toBe('not a blob');
	});
});
