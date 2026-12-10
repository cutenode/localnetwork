import { describe, expect, it } from 'vitest';
import { namedIssues } from './issues.ts';

describe('namedIssues', () => {
	it('reads closing and non-closing magic words in the description', () => {
		expect(namedIssues('Fixes LOC-12.\n\nPart of loc-3, and closes LOC-4', 'feature')).toEqual([
			'LOC-12',
			'LOC-3',
			'LOC-4'
		]);
	});

	it('reads a two-word magic word across a line break', () => {
		expect(namedIssues('This is part\nof LOC-7', 'feature')).toEqual(['LOC-7']);
	});

	it("reads the branch Linear's copy git branch name gives", () => {
		expect(namedIssues(null, 'bnb/loc-1386-linear-as-code')).toEqual(['LOC-1386']);
	});

	it('names each issue once, description first', () => {
		expect(namedIssues('Fixes LOC-9', 'bnb/loc-9-thing')).toEqual(['LOC-9']);
	});

	it("skips bare identifiers, relation words, words that only end in one, and the template's hints", () => {
		const body = 'See LOC-1. Related to LOC-2. Suffixes LOC-3. <!-- Fixes LOC-4 -->';

		expect(namedIssues(body, 'v10101a/green-mode')).toEqual([]);
	});

	it('reads what follows a comment, and nothing in one left open', () => {
		expect(namedIssues('<!-- Fixes LOC-1 --> Fixes LOC-2 <!-- Fixes LOC-3', 'feature')).toEqual(['LOC-2']);
	});

	it('skips a branch where the identifier runs into more digits or letters', () => {
		expect(namedIssues('', 'bnb/aloc-12-x')).toEqual([]);
	});
});
