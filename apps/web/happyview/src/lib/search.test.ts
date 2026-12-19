import { describe, expect, it } from 'internal.test';
import { type Item, type Performer, performerFilter, relevance, searchPage, searchSort, terms } from './search';

const PERFORMER: Performer = {
	name: 'Neon Tide',
	tagline: 'Warehouse sets',
	bio: 'Résident at Tresor',
	genres: ['hard techno'],
	location: { locality: 'Berlin', country: 'DE' }
};

describe('terms', () => {
	it('should split search text into up to 8 lowercase words, keeping accented words whole', () => {
		expect(terms('Résident, TECHNO! a b c d e f g h')).toEqual(['résident', 'techno', 'a', 'b', 'c', 'd', 'e', 'f']);
	});
});

describe('relevance', () => {
	it('should weight a word by where it starts a word: name 10, tagline 4, about 1, genres 6, place 3', () => {
		expect(
			['neon', 'ware', 'tres', 'tech', 'berl'].map((term) => relevance(PERFORMER, [` ${term}`]) ?? 'none')
		).toEqual([10, 4, 1, 6, 3]);
	});

	it('should add up every word, and match nothing when one word is nowhere', () => {
		expect(relevance(PERFORMER, [' neon', ' techno']) ?? 'none').toBe(16);
		expect(relevance(PERFORMER, [' neon', ' house']) ?? 'none').toBe('none');
		expect(relevance(PERFORMER, [' eon']) ?? 'none').toBe('none');
	});

	it("should read highlights and genres that aren't lists as none", () => {
		// SAFETY: a record script checks a list by its items, so an empty JSON object passes as one.
		const odd = { ...PERFORMER, genres: {} as string[], highlights: {} as string[] };

		expect(relevance(odd, [' neon']) ?? 'none').toBe(10);
	});
});

describe('performerFilter', () => {
	it('should keep performers playing a wanted genre or a close one, with a wanted format and set type', () => {
		const wanted = performerFilter({ genres: ['techno'], formats: ['vinyl'], setTypes: ['peak'] });

		expect(
			[
				{ ...PERFORMER, formats: ['vinyl', 'cdj'], setTypes: ['peak'] },
				{ ...PERFORMER, genres: ['disco'], formats: ['vinyl'], setTypes: ['peak'] },
				{ ...PERFORMER, formats: ['cdj'], setTypes: ['peak'] },
				{ ...PERFORMER, formats: ['vinyl'] }
			].map(wanted)
		).toEqual([true, false, false, false]);
	});

	it('should keep everyone when nothing is asked for', () => {
		expect(performerFilter({})(PERFORMER)).toBe(true);
	});
});

describe('searchSort', () => {
	it('should sort as asked, else by relevance with words, by distance near a place, or newest first', () => {
		const near = { lat: 52.52, lng: 13.4, cos: 0.6 };

		expect([
			searchSort({ sort: 'name' }, [' neon'], near),
			searchSort({}, [' neon'], near),
			searchSort({}, [], near),
			searchSort({}, [], undefined)
		]).toEqual(['name', 'relevance', 'distance', 'recent']);
	});
});

describe('searchPage', () => {
	it('should rank by relevance, ties keeping their order, and page with a cursor', () => {
		const items = [item('a', 3), item('b', 13), item('c', 3), item('d', 13)];

		expect(searchPage(items, 'relevance', { limit: 3 }, [' x'])).toEqual({
			page: ['b', 'd', 'a'],
			total: 4,
			cursor: '3'
		});
		expect(searchPage(items, 'relevance', { limit: 3, cursor: '3' }, [' x'])).toEqual({ page: ['c'], total: 4 });
	});

	it('should sort by distance, unknown distances last, ties keeping their order', () => {
		const items = [item('far', 1, 90), item('unknown', 1), item('near', 1, 2), item('also near', 1, 2)];

		expect(searchPage(items, 'distance', {}, []).page).toEqual(['near', 'also near', 'far', 'unknown']);
	});

	it('should keep the order it was given for newest first, and read a cursor that is no count as the first page', () => {
		const items = [item('a', 1), item('b', 1)];

		expect(['x', '-1', '1.5', ' 1 '].map((cursor) => searchPage(items, 'recent', { cursor }, []).page)).toEqual([
			['a', 'b'],
			['a', 'b'],
			['a', 'b'],
			['b']
		]);
	});
});

// Helpers

let given = 0;

/** A result named `view`, in the order the tests make them. */
function item(view: string, rank: number, km?: number): Item<string> {
	given += 1;

	return { view, rank, km, i: given };
}
