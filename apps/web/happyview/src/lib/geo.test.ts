import { describe, expect, it } from 'internal.test';
import { distanceKm, meters, point, withinBox } from './geo';

const BERLIN = { latE6: 52_520_000, lngE6: 13_405_000 };

describe('point', () => {
	it('should read a place from integer E6 params only', () => {
		const places = [point(BERLIN.latE6, BERLIN.lngE6), point(BERLIN.latE6, undefined), point(1.5, 2)];

		expect(places.map((place) => place?.lat ?? 'none')).toEqual([52.52, 'none', 'none']);
	});
});

describe('distanceKm', () => {
	it('should measure the great-circle distance in kilometres', () => {
		const berlin = must(point(BERLIN.latE6, BERLIN.lngE6));

		// To Potsdam: 27.19121258777598 km.
		expect(meters(distanceKm(berlin, 52_390_600, 13_064_500))).toBe(27_191);
	});
});

describe('withinBox', () => {
	it('should bound latitude and one longitude range around a place', () => {
		const { values } = withinBox(must(point(BERLIN.latE6, BERLIN.lngE6)), 50, 'record', 'location');

		expect(values.length).toBe(4);
	});

	it('should take longitudes on both sides of the antimeridian', () => {
		const { clause, values } = withinBox(must(point(-17_000_000, 179_500_000)), 200, 'record', 'location');

		// 200 km is 1.878713 degrees of longitude at 17 degrees south, so the box reaches 181.378713 degrees east.
		expect(values.slice(2)).toEqual([177_621_286, 180_000_000, -180_000_000, -178_621_286]);
		expect(clause.split(' OR ').length).toBe(2);
	});

	it('should take every longitude near a pole', () => {
		expect(withinBox(must(point(89_990_000, 0)), 50, 'record', 'location').values.length).toBe(2);
	});
});

// Helpers

function must<T>(value: T | undefined): T {
	if (value === undefined) throw new Error('expected a value');

	return value;
}
