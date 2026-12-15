import { describe, expect, it } from 'vitest';
import { ciFilters, filterPaths, selected, selecting } from './ci-filters.ts';

describe('selected', () => {
	const paths = ['crates/**', 'Cargo.lock', '!**/*.md', '!**/tests/**'];

	it('takes a file a glob matches and no exclusion does', () => {
		expect(selected(paths, ['crates/a/src/lib.rs'])).toBe('crates/a/src/lib.rs');
		expect(selected(paths, ['README.md', 'Cargo.lock'])).toBe('Cargo.lock');
	});
	it('leaves out excluded and unmatched files', () => {
		expect(selected(paths, ['crates/a/README.md', 'crates/a/tests/it.rs', 'apps/web/x.ts', ''])).toBeUndefined();
	});
});

describe('selecting', () => {
	const docs = selecting([['apps/web/**'], { 'added|deleted': 'docs/*.md' }, '!docs/private.md']);

	it('takes a file changed in one of the ways a glob names, and not in another way', () => {
		expect(docs('docs/new.md', 'added')).toBe(true);
		expect(docs('docs/new.md', 'deleted')).toBe(true);
		expect(docs('docs/new.md', 'modified')).toBe(false);
		expect(docs('apps/web/x.ts', 'modified')).toBe(true);
	});
	it("takes it whatever way it changed when there's no change to go by, as for a tree's files", () => {
		expect(docs('docs/new.md')).toBe(true);
		expect(docs('notes/new.md')).toBe(false);
	});
	it('leaves out an excluded file however it changed', () => {
		expect(docs('docs/private.md', 'added')).toBe(false);
	});
});

describe('filterPaths', () => {
	it("reads a filter's paths from ci.yml", () => {
		expect(filterPaths('locallibrary_release')).toContain('Cargo.lock');
		expect(filterPaths('locallibrary')).toContain('crates/**');
	});
	it('takes in the filters one is made of', () => {
		expect(filterPaths('locallibrary_budgets')).toEqual(
			expect.arrayContaining([...filterPaths('locallibrary'), 'tools/budgets/**'])
		);
	});
	it('keeps the globs for files changed only in some ways, which select by them', () => {
		const files = filterPaths('repo_checks_files');

		expect(files).toEqual([{ 'added|deleted|renamed': '**' }]);
		expect(selected(files, ['x.md'])).toBe('x.md');
		expect(selecting(files)('x.md', 'modified')).toBe(false);
	});
	it('throws for a filter ci.yml lacks', () => {
		expect(() => filterPaths('no_such_filter')).toThrow('ci.yml has no no_such_filter paths filter');
	});
});

describe('ciFilters', () => {
	it('has every filter the changes job writes, by name', () => {
		expect(Object.keys(ciFilters())).toEqual(expect.arrayContaining(['locallibrary', 'web', 'repo_checks_files']));
	});
});
