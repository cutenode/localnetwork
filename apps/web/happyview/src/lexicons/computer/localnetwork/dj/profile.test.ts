import { describe, expect, it } from 'internal.test';
import { deliver, property } from '../../../../lib/record-testing';

const DJ_PROFILE = 'computer.localnetwork.dj.profile';

const record = { generatedAt: '2026-10-01T00:00:00.000Z', tempo: { low: 120, high: 132, median: 126 } };

describe('dj.profile record script', () => {
	it("should keep every account's record at the key self as written", async () => {
		expect((await deliver(DJ_PROFILE, 'did:plc:anyone', 'self', record)).kept).toEqual({
			$type: DJ_PROFILE,
			...record
		});
	});

	it('should skip one at any other key', async () => {
		expect((await deliver(DJ_PROFILE, 'did:plc:anyone', 'other', record)).kept).toBeNull();
	});

	it('should remove a deleted one', async () => {
		// Arrange
		await deliver(DJ_PROFILE, 'did:plc:gone', 'self', record);

		// Act
		const { kept } = await deliver(DJ_PROFILE, 'did:plc:gone', 'self', null);

		// Assert
		expect(kept).toBeNull();
	});

	it('should never fail, and keep every record it lets in as written', async () => {
		// Act
		const kept = await property(
			521,
			DJ_PROFILE,
			() => record,
			{ authors: ['did:plc:ada', 'did:plc:bea'], rkeys: ['self', 'self', '3kother'] },
			(stored, given) => expect(stored).toEqual(given)
		);

		// Assert
		expect(kept > 0).toBe(true);
	});
});
