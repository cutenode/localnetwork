import { describe, expect, it } from 'internal.test';
import { deliver, type JsonObject, property, ROOT } from '../../../lib/record-testing';

const EPK = 'computer.localnetwork.epk';

/** A DJ's performer URI: their profile. */
const DJ = 'at://did:plc:dj/computer.localnetwork.profile/self';

/** An act's performer URI: the root's listing of it. */
const ACT = `at://${ROOT}/computer.localnetwork.listing/3kact`;

/** A press kit for the DJ, with `fields` over the defaults. */
const epk = (fields: JsonObject = {}): JsonObject => ({
	performer: DJ,
	title: 'Clubs',
	access: { anyone: 'review' },
	createdAt: '2026-10-01T00:00:00.000Z',
	...fields
});

/** Delivers `did`'s press kit at `rkey`; answers with what was kept. */
const write = async (did: string, rkey: string, record: JsonObject) => (await deliver(EPK, did, rkey, record)).kept;

describe('epk record script', () => {
	it("should keep the root's press kits of a DJ as written", async () => {
		expect(await write(ROOT, 'dj', epk())).toEqual({ $type: EPK, ...epk() });
	});

	it("should skip press kits by anyone but the root, and of anything but a DJ's profile", async () => {
		// Act
		const kept = [
			await write('did:plc:dj', 'theirs', epk()),
			await write(ROOT, 'act', epk({ performer: ACT })),
			await write(ROOT, 'elsewhere', epk({ performer: 'at://did:plc:stranger/computer.localnetwork.listing/3kact' })),
			await write(ROOT, 'other', epk({ performer: 'at://did:plc:dj/computer.localnetwork.profile/other' })),
			await write(ROOT, 'set', epk({ performer: 'at://did:plc:dj/computer.localnetwork.dj.set/3kset' })),
			await write(ROOT, 'odd', epk({ performer: 7 }))
		];

		// Assert
		expect(kept).toEqual(kept.map(() => null));
	});

	it('should remove a deleted press kit', async () => {
		// Arrange
		await write(ROOT, 'gone', epk());

		// Act
		const { kept } = await deliver(EPK, ROOT, 'gone', null);

		// Assert
		expect(kept).toBeNull();
	});

	it('should never fail, and keep every record it lets in as written', async () => {
		// Act
		const kept = await property(
			521,
			EPK,
			() => epk(),
			{ authors: [ROOT, 'did:plc:dj', 'did:plc:stranger'], rkeys: ['3kprop1', '3kprop2'] },
			(stored, given) => expect(stored).toEqual(given)
		);

		// Assert
		expect(kept > 0).toBe(true);
	});
});
