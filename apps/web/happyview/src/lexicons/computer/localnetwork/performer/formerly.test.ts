import { describe, expect, it } from 'internal.test';
import { deliver, type JsonObject, LONGEST_DID, property, ROOT } from '../../../../lib/record-testing';

const FORMERLY = 'computer.localnetwork.performer.formerly';

const valid: JsonObject = {
	project: `at://${ROOT}/computer.localnetwork.project/3kold`,
	performer: 'at://did:plc:dj/computer.localnetwork.profile/self',
	createdAt: '2026-11-01T00:00:00.000Z'
};

/** Delivers `did`'s record at `rkey`; answers with what was kept. */
const write = async (rkey: string, record: JsonObject, did = ROOT) => (await deliver(FORMERLY, did, rkey, record)).kept;

describe('formerly record script', () => {
	it("should keep the root's records as written", async () => {
		expect(await write('tierney-cyren', valid)).toEqual({ $type: FORMERLY, ...valid });
	});

	it("should skip another account's, and one with a field of the wrong type", async () => {
		expect([
			await write('squat', valid, 'did:plc:stranger'),
			await write('odd', { ...valid, performer: 7 }),
			await write('undated', { ...valid, createdAt: null })
		]).toEqual([null, null, null]);
	});

	it('should keep the longest record its lexicon allows within the instruction limit', async () => {
		// Arrange
		const longestRecord = {
			...valid,
			project: `at://${ROOT}/computer.localnetwork.project/${'p'.repeat(512)}`,
			performer: `at://${LONGEST_DID}/computer.localnetwork.profile/self`
		};

		// Act
		const kept = await write('p'.repeat(512), longestRecord);

		// Assert
		expect(kept).toEqual({ $type: FORMERLY, ...longestRecord });
	});

	it('should never fail, and keep every record it lets in as written', async () => {
		// Act
		const kept = await property(
			521,
			FORMERLY,
			() => valid,
			{ authors: [ROOT, ROOT, 'did:plc:stranger'], rkeys: ['prop-one', 'prop-two'] },
			(stored, given) => expect(stored).toEqual(given)
		);

		// Assert
		expect(kept > 0).toBe(true);
	});
});
