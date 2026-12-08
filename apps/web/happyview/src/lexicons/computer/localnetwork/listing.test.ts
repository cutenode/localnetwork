import { describe, expect, it } from 'internal.test';
import { deliver, type JsonObject, property, ROOT } from '../../../lib/record-testing';

const LISTING = 'computer.localnetwork.listing';

const valid = {
	kind: 'act',
	name: 'Crew',
	people: [{ did: 'did:plc:ada', role: 'member' }],
	updatedAt: '2026-01-01T00:00:00.000Z'
};

/** Delivers `did`'s listing at `rkey`; answers with what was kept. */
const list = async (rkey: string, record: JsonObject, did = ROOT) => (await deliver(LISTING, did, rkey, record)).kept;

describe('listing record script', () => {
	it("should keep the root's act, party and venue listings as written", async () => {
		// Arrange
		const act = { ...valid, managers: ['did:plc:bea'], fields: { form: 'duo' } };
		const party = { ...valid, kind: 'party', people: [] };

		// Act
		const kept = [
			await list('3kact', act),
			await list('3kparty', party),
			await list('3kvenue', { ...valid, kind: 'venue' })
		];

		// Assert
		expect(kept).toEqual([
			{ $type: LISTING, ...act },
			{ $type: LISTING, ...party },
			{ $type: LISTING, ...valid, kind: 'venue' }
		]);
	});

	it("should skip another account's listings", async () => {
		expect(await list('3ksquat', valid, 'did:plc:stranger')).toBeNull();
	});

	it('should skip a listing with a field the directory reads of the wrong type', async () => {
		// Act
		const kept = [
			await list('3kkind', { ...valid, kind: 'label' }),
			await list('3kname', { ...valid, name: 7 }),
			await list('3krole', { ...valid, people: [{ did: 'did:plc:ada' }] }),
			await list('3kdate', { ...valid, updatedAt: 1 })
		];

		// Assert
		expect(kept).toEqual([null, null, null, null]);
	});

	it('should remove an unlisted act', async () => {
		// Arrange
		await list('3kgone', valid);

		// Act
		const { kept } = await deliver(LISTING, ROOT, '3kgone', null);

		// Assert
		expect(kept).toBeNull();
	});

	it('should keep the longest listing its lexicon allows within the instruction limit', async () => {
		// Arrange
		const people = Array.from({ length: 50 }, (_, i) => ({ did: `did:plc:person${i}`, role: 'member' }));

		// Act
		const kept = await list('3klong', { ...valid, people });

		// Assert
		expect(kept).toMatchObject({ name: 'Crew' });
	});

	it('should never fail, and keep every record it lets in as written', async () => {
		// Act
		const kept = await property(
			521,
			LISTING,
			() => valid,
			{ authors: [ROOT, ROOT, 'did:plc:stranger'], rkeys: ['3kprop1', '3kprop2'] },
			(stored, given) => expect(stored).toEqual(given)
		);

		// Assert
		expect(kept > 0).toBe(true);
	});
});
