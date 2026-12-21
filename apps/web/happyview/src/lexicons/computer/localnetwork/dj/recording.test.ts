import { describe, expect, it } from 'internal.test';
import { deliver, type JsonObject, LONGEST_DID, mistyped, property } from '../../../../lib/record-testing';

const RECORDING = 'computer.localnetwork.dj.recording';

const AUDIO = {
	$type: 'blob',
	ref: { $link: 'bafkreihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku' },
	mimeType: 'audio/mp4',
	size: 125_000_000
};

const createdAt = '2026-10-01T00:00:00.000Z';

/** What a recording says about itself besides its audio. */
const ABOUT = {
	title: 'Warehouse, 2026-10-03',
	artist: 'Ada',
	imageUrl: 'https://images.test/warehouse.jpg',
	downloadPolicy: 'ask'
};

/** Delivers a recording at `rkey`; answers with what was kept. */
const record = async (rkey: string, fields: JsonObject) =>
	(await deliver(RECORDING, 'did:plc:anyone', rkey, fields)).kept;

describe('dj.recording record script', () => {
	it("should keep every account's recordings with only what the site plays them by", async () => {
		expect(
			await record('3kept', { audioBlob: AUDIO, duration: 7_200, ...ABOUT, createdAt, album: 'not in the lexicon' })
		).toEqual({ audioBlob: AUDIO, duration: 7_200, ...ABOUT, createdAt });
	});

	it('should leave out a length that is not a positive whole number of seconds', async () => {
		// Act
		const kept = [
			await record('3unmeasured', { audioBlob: AUDIO, duration: 0, createdAt }),
			await record('3fraction', { audioBlob: AUDIO, duration: 1.5, createdAt })
		];

		// Assert
		expect(kept).toEqual([
			{ audioBlob: AUDIO, createdAt },
			{ audioBlob: AUDIO, createdAt }
		]);
	});

	it('should leave out a title, artist, cover or download policy that is not text the lexicon takes', async () => {
		// Act
		const kept = await record('3mistyped', {
			audioBlob: AUDIO,
			title: 't'.repeat(257),
			artist: 7,
			imageUrl: { href: ABOUT.imageUrl },
			downloadPolicy: 'd'.repeat(65),
			createdAt
		});

		// Assert
		expect(kept).toEqual({ audioBlob: AUDIO, createdAt });
	});

	it('should skip a recording without an audio blob', async () => {
		// Act
		const kept = [
			await record('3link', { audioBlob: 'https://mixes.test/one.m4a', createdAt }),
			await record('3unlinked', { audioBlob: { ...AUDIO, ref: {} }, createdAt }),
			await record('3negative', { audioBlob: { ...AUDIO, size: -1 }, createdAt }),
			await record('3untyped', { audioBlob: { ...AUDIO, $type: 'file' }, createdAt }),
			await record('3renamed', { audio: AUDIO, durationSeconds: 7_200, createdAt }),
			await record('3silent', { createdAt })
		];

		// Assert
		expect(kept).toEqual(kept.map(() => null));
	});

	it('should remove a deleted recording', async () => {
		// Arrange
		await record('3gone', { audioBlob: AUDIO, createdAt });

		// Act
		const { kept } = await deliver(RECORDING, 'did:plc:anyone', '3gone', null);

		// Assert
		expect(kept).toBeNull();
	});

	it('should keep the longest recording its lexicon allows within the instruction limit', async () => {
		// Arrange
		const audioBlob = { ...AUDIO, size: 314_572_800 };

		// Act
		const { kept } = await deliver(RECORDING, LONGEST_DID, '3klongest', { audioBlob, duration: 86_400, createdAt });

		// Assert
		expect(kept).toEqual({ audioBlob, duration: 86_400, createdAt });
	});

	it('should never fail, and keep the audio as written and every field it keeps of its type', async () => {
		// Act
		const kept = await property(
			521,
			RECORDING,
			() => ({ audioBlob: AUDIO, duration: 3_600, ...ABOUT, createdAt }),
			{ authors: ['did:plc:ada', 'did:plc:bea'], rkeys: ['3kprop1', '3kprop2'] },
			(stored, given) =>
				expect(
					mistyped(
						stored,
						given,
						{
							audioBlob: 'object',
							duration: 'integer',
							title: 'string',
							artist: 'string',
							imageUrl: 'string',
							downloadPolicy: 'string',
							createdAt: 'string'
						},
						['audioBlob']
					)
				).toEqual([])
		);

		// Assert
		expect(kept > 0).toBe(true);
	});
});
