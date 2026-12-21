import { describe, expect, it } from 'internal.test';
import { deliver, property } from '../../../../lib/record-testing';

const PICKS = 'computer.localnetwork.dj.picks';

const record = {
	tracks: [{ trackName: 'Night Bus', artist: 'Ferrule', recordingMbId: 'mbid:6f1c2d84-3b9e-4c1a-9d57-0e2b8a4f7c31' }],
	updatedAt: '2026-10-01T00:00:00.000Z'
};

describe('dj.picks record script', () => {
	it("should keep every account's Picks at the key self as written", async () => {
		expect((await deliver(PICKS, 'did:plc:anyone', 'self', record)).kept).toEqual({ $type: PICKS, ...record });
	});

	it('should skip Picks at any other key', async () => {
		expect((await deliver(PICKS, 'did:plc:anyone', 'other', record)).kept).toBeNull();
	});

	it('should skip Picks without a track list', async () => {
		expect((await deliver(PICKS, 'did:plc:listless', 'self', { updatedAt: record.updatedAt })).kept).toBeNull();
	});

	it('should keep an empty object as an empty track list', async () => {
		expect((await deliver(PICKS, 'did:plc:empty', 'self', { ...record, tracks: {} })).kept).toMatchObject({
			tracks: []
		});
	});

	it('should keep nothing of a track the DJ chose not to name but that', async () => {
		// Arrange
		const hidden = { trackName: 'Unreleased Dub', artist: 'Ferrule', isrc: 'DEA622600199', unidentified: true };

		// Act
		const { kept } = await deliver(PICKS, 'did:plc:hider', 'self', { ...record, tracks: [...record.tracks, hidden] });

		// Assert
		expect(kept).toEqual({ $type: PICKS, ...record, tracks: [...record.tracks, { unidentified: true }] });
	});

	it('should remove deleted Picks', async () => {
		// Arrange
		await deliver(PICKS, 'did:plc:gone', 'self', record);

		// Act
		const { kept } = await deliver(PICKS, 'did:plc:gone', 'self', null);

		// Assert
		expect(kept).toBeNull();
	});

	it('should never fail, and keep every named track it lets in as written', async () => {
		// Act
		const kept = await property(
			1057,
			PICKS,
			() => record,
			{ authors: ['did:plc:ada', 'did:plc:bea'], rkeys: ['self', 'self', '3kother'] },
			(stored, given) => expect(stored).toEqual({ ...given, tracks: Array.isArray(given.tracks) ? given.tracks : [] })
		);

		// Assert
		expect(kept > 0).toBe(true);
	});
});
