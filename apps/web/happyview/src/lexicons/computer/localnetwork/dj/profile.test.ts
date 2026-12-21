import { describe, expect, it } from 'internal.test';
import { deliver, LONGEST_DID, longest, property } from '../../../../lib/record-testing';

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

	it('should keep the longest record its lexicon allows within the instruction limit', async () => {
		// Arrange
		const shares = Array.from({ length: 10 }, () => ({ name: longest(1000, 200), share: 10 }));

		const longestRecord = {
			generatedAt: '2026-10-01T00:00:00.000Z',
			precision: longest(32),
			basis: longest(32),
			sets: { total: { atLeast: 100 }, since: 2001, medianTracks: 24 },
			energy: { high: 30, mid: 40, low: 30 },
			genres: shares,
			artists: shares,
			era: { medianYear: 2019, recent: 20 },
			library: { tracks: { count: 12_000 }, playlists: { count: 300 } },
			players: Array.from({ length: 16 }, () => ({ model: longest(64) }))
		};

		// Act
		const { kept } = await deliver(DJ_PROFILE, LONGEST_DID, 'self', longestRecord);

		// Assert
		expect(kept).toEqual({ $type: DJ_PROFILE, ...longestRecord });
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
