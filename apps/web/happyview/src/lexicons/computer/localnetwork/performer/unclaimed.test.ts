import { describe, expect, it } from 'internal.test';
import { deliver, type JsonObject, property, ROOT } from '../../../../lib/record-testing';

const UNCLAIMED = 'computer.localnetwork.performer.unclaimed';

const valid = {
	name: 'DJ Ada',
	links: [{ kind: 'soundcloud', url: 'https://soundcloud.com/ada' }],
	createdAt: '2026-01-01T00:00:00.000Z',
	updatedAt: '2026-01-01T00:00:00.000Z'
};

/** Delivers `did`'s unclaimed DJ at `rkey`; answers with what was kept. */
const add = async (rkey: string, record: JsonObject, did = ROOT) => (await deliver(UNCLAIMED, did, rkey, record)).kept;

describe('unclaimed DJ record script', () => {
	it("should keep the root's unclaimed DJs as written, claimed or not, with or without links", async () => {
		// Arrange
		const claimed = { ...valid, claimedBy: 'did:plc:ada', claimedAt: '2026-02-01T00:00:00.000Z' };
		const { links: _links, ...bare } = valid;

		// Act
		const kept = [await add('3kada', valid), await add('3kclaimed', claimed), await add('3kbare', bare)];

		// Assert
		expect(kept).toEqual([
			{ $type: UNCLAIMED, ...valid },
			{ $type: UNCLAIMED, ...claimed },
			{ $type: UNCLAIMED, ...bare }
		]);
	});

	it("should skip another account's unclaimed DJs", async () => {
		expect(await add('3ksquat', valid, 'did:plc:stranger')).toBeNull();
	});

	it('should skip an unclaimed DJ with a field the directory reads of the wrong type', async () => {
		// Act
		const kept = [
			await add('3kname', { ...valid, name: 7 }),
			await add('3klinks', { ...valid, links: [{ kind: 'soundcloud' }] }),
			await add('3kclaim', { ...valid, claimedBy: 7 }),
			await add('3kmade', { ...valid, createdAt: null }),
			await add('3kdate', { ...valid, updatedAt: 1 })
		];

		// Assert
		expect(kept).toEqual([null, null, null, null, null]);
	});

	it('should remove a deleted unclaimed DJ', async () => {
		// Arrange
		await add('3kgone', valid);

		// Act
		const { kept } = await deliver(UNCLAIMED, ROOT, '3kgone', null);

		// Assert
		expect(kept).toBeNull();
	});

	it('should never fail, and keep every record it lets in as written', async () => {
		// Act
		const kept = await property(
			523,
			UNCLAIMED,
			() => valid,
			{ authors: [ROOT, ROOT, 'did:plc:stranger'], rkeys: ['3kprop1', '3kprop2'] },
			(stored, given) => expect(stored).toEqual(given)
		);

		// Assert
		expect(kept > 0).toBe(true);
	});
});
