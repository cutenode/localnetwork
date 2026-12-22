import { describe, expect, it } from 'internal.test';
import { asciiLower, asciiUpper, byteLength, compareBytes, musicBrainzId, normalizeName } from './checks';

describe('asciiLower', () => {
	it('should lower A to Z and leave every other letter as it is', () => {
		expect(asciiLower('Neon TIDE Über 100% A%42')).toBe('neon tide Über 100% a%42');
	});
});

describe('asciiUpper', () => {
	it('should raise a to z and leave every other letter as it is', () => {
		expect(asciiUpper('neon tide über ŉ 100% a%4f')).toBe('NEON TIDE üBER ŉ 100% A%4F');
	});
});

describe('byteLength', () => {
	it('should count UTF-8 bytes, as a lexicon maxLength does', () => {
		expect(['abc', 'é', '€', '🎧', ' %'].map(byteLength)).toEqual([3, 2, 3, 4, 2]);
	});
});

describe('compareBytes', () => {
	it('should sort byte by byte, uppercase before lowercase', () => {
		expect(['b', 'B', 'a', 'A', 'ab'].sort(compareBytes)).toEqual(['A', 'B', 'a', 'ab', 'b']);
	});

	it('should sort characters past U+FFFF after the rest, as UTF-8 does', () => {
		// UTF-16 puts the surrogate pair of 🎧 before U+FFFD; UTF-8 puts it after.
		expect(['🎧', '�'].sort(compareBytes)).toEqual(['�', '🎧']);
	});

	it('should put a string before a longer one it starts', () => {
		expect([compareBytes('ab', 'abc'), compareBytes('abc', 'ab'), compareBytes('ab', 'ab')]).toEqual([-1, 1, 0]);
	});
});

describe('normalizeName', () => {
	it('should lower ASCII and fold whitespace runs to one space, none at the ends', () => {
		expect(normalizeName('  Ferrule \t\n Tide ')).toBe('ferrule tide');
	});

	it('should keep non-ASCII letters as they are', () => {
		expect(normalizeName('Älskar')).toBe('Älskar');
	});
});

describe('musicBrainzId', () => {
	const UUID = '89ad4ac3-39f7-470e-963a-56509c546377';

	it('should take either form, in any case, as the bare lowercase UUID', () => {
		const ids = [UUID, `mbid:${UUID}`, `MBID:${UUID.toUpperCase()}`].map((value) => musicBrainzId(value) ?? 'none');

		expect(ids).toEqual([UUID, UUID, UUID]);
	});

	it("should refuse what isn't a UUID", () => {
		expect([`${UUID}x`, 'mbid:', `mbid:mbid:${UUID}`].map((value) => musicBrainzId(value) ?? 'none')).toEqual([
			'none',
			'none',
			'none'
		]);
	});
});
