import { describe, expect, it } from 'internal.test';
import { deliver, longest, mistyped, property, ROOT } from '../../../lib/record-testing';
import { isObject } from '../../../lib/records';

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

	it('should keep the longest point its lexicon allows within the instruction limit', async () => {
		// Arrange: the longest record key, country and source. The other strings have no limit, and the script only reads
		// their types, so a long one costs no more than a short one.
		const longestPoint = {
			...point,
			address: { ...point.address, locality: 'x'.repeat(1_000), country: 'D'.repeat(10) },
			source: longest(32)
		};

		// Act
		const { kept } = await deliver(CITY, ROOT, 'p'.repeat(512), longestPoint);

		// Assert
		expect(kept).toEqual({ $type: CITY, ...longestPoint });
	});

	it('should never fail, and keep only points with every field the directory reads of its type', async () => {
		// Act
		const kept = await property(
			1512,
			CITY,
			() => point,
			{ authors: [ROOT, 'did:plc:stranger'], rkeys: ['3kcity1', '3kcity2'] },
			(stored, given) => {
				const { address, geo } = isObject(stored) ? stored : {};

				expect([
					...mistyped(stored, given, { address: 'object', geo: 'object', source: 'string', createdAt: 'string' }),
					...mistyped(address ?? null, {}, { locality: 'string', country: 'string' }),
					...mistyped(geo ?? null, {}, { latitude: 'string', longitude: 'string' })
				]).toEqual([]);
			}
		);

		// Assert
		expect(kept > 0).toBe(true);
	});
});
