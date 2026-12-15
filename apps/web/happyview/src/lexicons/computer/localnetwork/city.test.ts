import { describe, expect, it } from 'internal.test';
import { deliver, ROOT } from '../../../lib/record-testing';

const CITY = 'computer.localnetwork.city';

const point = {
	address: { locality: 'Potsdam', region: 'Brandenburg', country: 'DE' },
	geo: { latitude: '52.3906', longitude: '13.0645' },
	source: 'geonames',
	createdAt: '2026-01-01T00:00:00.000Z'
};

describe('city record script', () => {
	it("should keep the root's city points", async () => {
		expect((await deliver(CITY, ROOT, 'potsdam', point)).kept).toEqual({ $type: CITY, ...point });
	});

	it("should skip another account's points, and points the directory can't read", async () => {
		// Act
		const kept = await Promise.all(
			[
				deliver(CITY, 'did:plc:stranger', 'a', point),
				deliver(CITY, ROOT, 'b', { ...point, address: { country: 'DE' } }),
				deliver(CITY, ROOT, 'c', { ...point, address: { ...point.address, region: 5 } }),
				deliver(CITY, ROOT, 'd', { ...point, geo: { latitude: 52.39, longitude: '13.0645' } }),
				deliver(CITY, ROOT, 'e', { ...point, geo: null })
			].map(async (delivery) => (await delivery).kept)
		);

		// Assert
		expect(kept).toEqual([null, null, null, null, null]);
	});

	it('should remove a deleted point', async () => {
		// Arrange
		await deliver(CITY, ROOT, 'f', point);

		// Act
		const { kept } = await deliver(CITY, ROOT, 'f', null);

		// Assert
		expect(kept).toBeNull();
	});
});
