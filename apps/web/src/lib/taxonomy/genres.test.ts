import { describe, expect, it } from 'vitest';
import { FAMILY_OF, GENRE_FAMILIES, findGenres, normalizeGenre, normalizeGenres, relatedGenres } from './genres';

describe('normalizeGenre', () => {
	it('lowercases, trims, collapses whitespace, and applies aliases', () => {
		expect(normalizeGenre('  Deep   House ')).toBe('deep house');
		expect(normalizeGenre('DnB')).toBe('drum and bass');
		expect(normalizeGenre('hip hop')).toBe('hip-hop');
		expect(normalizeGenre('UKG')).toBe('uk garage');
	});

	it('dedupes and caps lists', () => {
		expect(normalizeGenres(['House', 'house', ' HOUSE', 'techno'])).toEqual(['house', 'techno']);
		expect(normalizeGenres(['a', 'b', 'c'], 2)).toEqual(['a', 'b']);
		expect(normalizeGenres(['', 'x'.repeat(49), 'ok'])).toEqual(['ok']);
		// 25 characters but 50 bytes, over the lexicons' 48-byte limit.
		expect(normalizeGenres(['é'.repeat(25), 'é'.repeat(24)])).toEqual(['é'.repeat(24)]);
	});

	it('only applies real aliases, not Object.prototype keys', () => {
		expect(normalizeGenres(['constructor', 'toString'])).toEqual(['constructor', 'tostring']);
	});
});

describe('FAMILY_OF', () => {
	it('puts each genre in one family', () => {
		expect(FAMILY_OF.size).toBe(GENRE_FAMILIES.flatMap((family) => family.genres).length);
	});
});

describe('findGenres', () => {
	it('finds genres holding the query, nearest the start first, then A to Z', () => {
		expect(findGenres('dub', []).map(({ genre }) => genre)).toEqual(['dub', 'dub techno', 'dubstep']);
		expect(findGenres('tech', ['techno'], 3).map(({ genre }) => genre)).toEqual([
			'tech house',
			'dub techno',
			'afro tech'
		]);
	});

	it('finds a genre by its alias, with its family, and leaves out what is picked', () => {
		expect(findGenres('DnB', ['minimal drum and bass'])).toEqual([
			{ genre: 'drum and bass', family: FAMILY_OF.get('drum and bass') }
		]);
		expect(findGenres('lovers rock', [])).toEqual([]);
	});
});

describe('relatedGenres', () => {
	it('suggests the rest of the picked families, then the families near them, in taxonomy order', () => {
		expect(relatedGenres(['schranz'], 3)).toEqual(['techno', 'minimal', 'hard techno']);
		expect(
			relatedGenres(['jungle', 'liquid', 'neurofunk', 'jump up', 'minimal drum and bass', 'drum and bass'], 2)
		).toEqual(['uk garage', '2-step']);
	});

	it('suggests six by default and nothing for genres of their own', () => {
		expect(relatedGenres(['house'])).toHaveLength(6);
		expect(relatedGenres(['lovers rock'])).toEqual([]);
	});
});
