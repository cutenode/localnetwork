import { describe, expect, it } from 'internal.test';
import { deliver, property } from '../../../../lib/record-testing';

const SETTINGS = 'computer.localnetwork.locallibrary.settings';

const record = { updatedAt: '2026-10-01T00:00:00.000Z', player: { quantize: 'on' } };

describe('locallibrary.settings record script', () => {
	it("should keep every account's record at the key self as written", async () => {
		expect((await deliver(SETTINGS, 'did:plc:anyone', 'self', record)).kept).toEqual({ $type: SETTINGS, ...record });
	});

	it('should skip one at any other key', async () => {
		expect((await deliver(SETTINGS, 'did:plc:anyone', 'other', record)).kept).toBeNull();
	});

	it('should remove a deleted one', async () => {
		// Arrange
		await deliver(SETTINGS, 'did:plc:gone', 'self', record);

		// Act
		const { kept } = await deliver(SETTINGS, 'did:plc:gone', 'self', null);

		// Assert
		expect(kept).toBeNull();
	});

	it('should never fail, and keep every record it lets in as written', async () => {
		// Act
		const kept = await property(
			521,
			SETTINGS,
			() => record,
			{ authors: ['did:plc:ada', 'did:plc:bea'], rkeys: ['self', 'self', '3kother'] },
			(stored, given) => expect(stored).toEqual(given)
		);

		// Assert
		expect(kept > 0).toBe(true);
	});
});
