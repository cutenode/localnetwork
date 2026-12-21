import { describe, expect, it } from 'internal.test';
import { deliver, property } from '../../../../lib/record-testing';

const PLAYLIST = 'computer.localnetwork.dj.playlist';

const record = {
	name: 'Warm-up',
	tracks: [{ trackName: 'Night Bus', artist: 'Ferrule' }],
	createdAt: '2026-10-01T00:00:00.000Z'
};

describe('dj.playlist record script', () => {
	it("should keep every account's shared playlists as written, at any key", async () => {
		expect((await deliver(PLAYLIST, 'did:plc:anyone', '3kplaylist001', record)).kept).toEqual({
			$type: PLAYLIST,
			...record
		});
	});

	it('should keep only the latest of a playlist shared again', async () => {
		// Arrange
		await deliver(PLAYLIST, 'did:plc:sharer', '3kplaylist002', record);
		const again = { ...record, name: 'Warm-up, longer', tracks: [...record.tracks, { trackName: 'Signal Path' }] };

		// Act
		const { kept } = await deliver(PLAYLIST, 'did:plc:sharer', '3kplaylist002', again);

		// Assert
		expect(kept).toEqual({ $type: PLAYLIST, ...again });
	});

	it('should skip a playlist without a track list', async () => {
		expect((await deliver(PLAYLIST, 'did:plc:anyone', '3kplaylist003', { name: 'Empty' })).kept).toBeNull();
	});

	it('should keep nothing of a track the DJ chose not to name but that, across the longest playlist, within the limit', async () => {
		// Arrange: every other track hidden, with the name and IDs a writer shouldn't have left in.
		const hidden = { trackName: 'Unreleased Dub', artist: 'Ferrule', isrc: 'DEA622600199', unidentified: true };

		const tracks = Array.from({ length: 500 }, (_, i) =>
			i % 2 ? hidden : { trackName: `Track ${i}`, artist: 'Ferrule' }
		);

		// Act
		const { kept } = await deliver(PLAYLIST, 'did:plc:hider', '3kplaylist004', { ...record, tracks });

		// Assert
		expect(kept).toEqual({
			$type: PLAYLIST,
			...record,
			tracks: tracks.map((track) => (track === hidden ? { unidentified: true } : track))
		});
	});

	it('should remove a playlist the DJ stopped sharing', async () => {
		// Arrange
		await deliver(PLAYLIST, 'did:plc:gone', '3kplaylist005', record);

		// Act
		const { kept } = await deliver(PLAYLIST, 'did:plc:gone', '3kplaylist005', null);

		// Assert
		expect(kept).toBeNull();
	});

	it('should never fail, and keep every named track it lets in as written', async () => {
		// Act
		const kept = await property(
			1268,
			PLAYLIST,
			() => record,
			{ authors: ['did:plc:ada', 'did:plc:bea'], rkeys: ['3kone', '3ktwo'] },
			(stored, given) => expect(stored).toEqual({ ...given, tracks: Array.isArray(given.tracks) ? given.tracks : [] })
		);

		// Assert
		expect(kept > 0).toBe(true);
	});
});
