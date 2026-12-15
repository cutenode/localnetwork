import { describe, expect, it } from 'vitest';
import { COLLECTION } from '#lib/nsid.ts';
import type { Place } from '#lib/places.ts';
import { silentLogger } from '../logger';
import { ROOT } from '../testing/core';
import { FakeNetwork } from '../testing/fakes';
import { CityPoints, cityKey } from './city-points';

const POTSDAM: Place = {
	label: 'Potsdam, Brandenburg, Germany',
	city: 'Potsdam',
	region: 'Brandenburg',
	country: 'DE',
	latE6: 52_390_600,
	lngE6: 13_064_500
};

/** CityPoints over a fake network, and the root's points there, by key. */
function setup() {
	const net = new FakeNetwork();
	const points = new CityPoints({ root: async () => net.client(ROOT), logger: silentLogger });

	const stored = () => Object.fromEntries(net.listed(ROOT, COLLECTION.city).map(({ rkey, record }) => [rkey, record]));

	return { net, points, stored };
}

describe('cityKey', () => {
	it('keys a city by its country, region and name, ASCII case aside', () => {
		const key = cityKey({ locality: 'Potsdam', region: 'Brandenburg', country: 'DE' });

		expect(key).toMatch(/^[0-9a-f]{32}$/);
		expect(cityKey({ locality: 'POTSDAM', region: 'brandenburg', country: 'de' })).toBe(key);
		expect(cityKey({ locality: 'Potsdam', country: 'DE' })).not.toBe(key);
		// Other letters keep their case, as the directory's SQL compares them.
		expect(cityKey({ locality: 'Öhringen', country: 'DE' })).not.toBe(cityKey({ locality: 'öhringen', country: 'DE' }));
	});
});

describe('CityPoints', () => {
	it('writes a public point for each city a search found, keyed by the city', async () => {
		const { points, stored } = setup();

		await points.record([POTSDAM]);

		expect(stored()).toEqual({
			[cityKey({ locality: 'Potsdam', region: 'Brandenburg', country: 'DE' })]: {
				$type: COLLECTION.city,
				address: { locality: 'Potsdam', region: 'Brandenburg', country: 'DE' },
				geo: { latitude: '52.3906', longitude: '13.0645' },
				source: 'geonames',
				createdAt: expect.any(String)
			}
		});
	});

	it('keeps the point a city already has', async () => {
		const { points, stored } = setup();
		await points.record([POTSDAM]);

		await points.record([
			{ ...POTSDAM, latE6: 3 },
			{ ...POTSDAM, label: 'Other', city: 'Werder', latE6: 1, lngE6: 2 }
		]);

		expect(Object.values(stored()).map((record) => record?.geo)).toEqual([
			{ latitude: '52.3906', longitude: '13.0645' },
			{ latitude: '0.000001', longitude: '0.000002' }
		]);
	});

	it('gives no point to two cities of one name and country with no region', async () => {
		const { points, stored } = setup();
		const springfield: Place = { label: 'Springfield', city: 'Springfield', country: 'US', latE6: 1, lngE6: 1 };

		await points.record([springfield, { ...springfield, latE6: 2 }, { ...springfield, region: 'Illinois' }]);

		expect(Object.values(stored()).map((record) => record?.address)).toEqual([
			{ locality: 'Springfield', region: 'Illinois', country: 'US' }
		]);
	});

	it("doesn't throw when the root can't write", async () => {
		const { net, points, stored } = setup();
		net.failWrites(ROOT);

		await expect(points.record([POTSDAM])).resolves.toBeUndefined();
		expect(stored()).toEqual({});
	});
});
