import { describe, expect, it } from 'internal.test';
import {
	deliver,
	type JsonObject,
	LONGEST_DID,
	longest,
	longestUrl,
	property,
	ROOT
} from '../../../lib/record-testing';

const EPK = 'computer.localnetwork.epk';

/** A DJ's performer URI: their profile. */
const DJ = 'at://did:plc:dj/computer.localnetwork.profile/self';

/** An act's performer URI: the root's listing of it. */
const ACT = `at://${ROOT}/computer.localnetwork.listing/3kact`;

const CID = 'bafkreihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku';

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

	it('should keep the longest press kit its lexicon allows within the instruction limit', async () => {
		// Arrange
		const blob = (mimeType: string, size: number) => ({ $type: 'blob', ref: { $link: CID }, mimeType, size });
		const ref = (collection: string) => ({ uri: `at://${LONGEST_DID}/${collection}/3kref`, cid: CID });

		const longestKit = epk({
			performer: `at://${LONGEST_DID}/computer.localnetwork.profile/self`,
			title: longest(1000, 100),
			headline: longest(3000, 300),
			bio: longest(10_000, 1000),
			langs: ['en', 'de', 'fr'],
			mixes: Array.from({ length: 12 }, () => ({
				title: longest(1200, 120),
				url: longestUrl(2048),
				durationMinutes: 1440,
				year: 2100,
				tracklist: blob('application/json', 1_000_000),
				set: ref('computer.localnetwork.dj.set'),
				recording: ref('computer.localnetwork.dj.recording')
			})),
			photos: Array.from({ length: 10 }, () => ({
				image: blob('image/jpeg', 5_000_000),
				alt: longest(10_000, 1000),
				credit: longest(2000, 200),
				aspectRatio: { width: 3, height: 2 }
			})),
			access: { anyone: 'review', promoters: 'review', following: 'review', bookedWith: 'review' },
			updatedAt: '2026-10-02T00:00:00.000Z'
		});

		// Act
		const kept = await write(ROOT, 'longest', longestKit);

		// Assert
		expect(kept).toEqual({ $type: EPK, ...longestKit });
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
