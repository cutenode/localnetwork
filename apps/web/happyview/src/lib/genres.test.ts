import { describe, expect, it } from 'internal.test';
import { normalizeGenres, similarities } from './genres';

describe('normalizeGenres', () => {
	it('should lower, space and alias genres the way the app writes them', () => {
		expect(normalizeGenres(['Deep_House', ' DnB ', 'hip  hop'], 12)).toEqual([
			'deep house',
			'drum and bass',
			'hip-hop'
		]);
	});

	it('should leave out blanks, repeats, and anything over 48 bytes, up to `max`', () => {
		expect(normalizeGenres([' ', 'techno', 'Techno', 'é'.repeat(25), 'house', 'disco'], 2)).toEqual([
			'techno',
			'house'
		]);
	});

	it("should read genres that aren't a list as none", () => {
		// SAFETY: a record script checks a list by its items, so an empty JSON object passes as one.
		expect(normalizeGenres({} as string[], 12)).toEqual([]);
	});

	it("should never take an object's own properties for aliases", () => {
		expect(normalizeGenres(['constructor', 'toString'], 12)).toEqual(['constructor', 'tostring']);
	});
});

describe('similarities', () => {
	it("should rate a family's genres by how close they are, and leave out unrelated ones", () => {
		const house = similarities('house');

		expect(['house', 'deep house', 'disco', 'techno'].map((genre) => house.get(genre) ?? 0)).toEqual([
			1, 0.75, 0.3, 0.3
		]);
		expect(similarities('deep house').get('tech house') ?? 0).toBe(0.6);
		expect(house.has('reggaeton')).toBe(false);
	});

	it('should find a family by its id and rate an unknown genre only against itself', () => {
		expect(similarities('bass').get('dubstep') ?? 0).toBe(0.75);
		expect([...similarities('vaporwave')]).toEqual([['vaporwave', 1]]);
	});
});
