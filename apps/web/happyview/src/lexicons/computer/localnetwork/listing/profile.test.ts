import { describe, expect, it } from 'internal.test';
import { deliver, LONGEST_DID, property, ROOT } from '../../../../lib/record-testing';

const LISTING_PROFILE = 'computer.localnetwork.listing.profile';

const createdAt = '2026-01-01T00:00:00.000Z';

/** Delivers `did`'s listing of `subject` at `rkey`; answers with what was kept. */
const list = async (did: string, rkey: string, subject: Json) =>
	(await deliver(LISTING_PROFILE, did, rkey, { subject, createdAt })).kept;

describe('listing.profile record script', () => {
	it("should keep the root's DJ listings keyed by the DJ they name", async () => {
		expect(await list(ROOT, 'did:plc:ada', 'did:plc:ada')).toEqual({
			$type: LISTING_PROFILE,
			subject: 'did:plc:ada',
			createdAt
		});
	});

	it('should skip a listing keyed by another DID, or by another account', async () => {
		// Act
		const kept = [
			await list(ROOT, 'did:plc:bea', 'did:plc:ada'),
			await list(ROOT, 'did:plc:cy', 7),
			await list('did:plc:stranger', 'did:plc:ada', 'did:plc:ada')
		];

		// Assert
		expect(kept).toEqual([null, null, null]);
	});

	it('should skip a listing without a createdAt', async () => {
		expect((await deliver(LISTING_PROFILE, ROOT, 'did:plc:di', { subject: 'did:plc:di' })).kept).toBeNull();
	});

	it('should remove an unlisted DJ', async () => {
		// Arrange
		await list(ROOT, 'did:plc:ed', 'did:plc:ed');

		// Act
		const { kept } = await deliver(LISTING_PROFILE, ROOT, 'did:plc:ed', null);

		// Assert
		expect(kept).toBeNull();
	});

	it('should keep the longest listing its lexicon allows within the instruction limit', async () => {
		// Arrange: the key is the DJ's DID, and a record key is at most 512 characters.
		const subject = `did:plc:${'a'.repeat(504)}`;
		const request = `at://${LONGEST_DID}/computer.localnetwork.moderation.request/3krequest`;

		// Act
		const { kept } = await deliver(LISTING_PROFILE, ROOT, subject, { subject, request, createdAt });

		// Assert
		expect(kept).toEqual({ $type: LISTING_PROFILE, subject, request, createdAt });
	});

	it('should never fail, and keep every record it lets in as written', async () => {
		// Act
		const kept = await property(
			521,
			LISTING_PROFILE,
			() => ({ subject: 'did:plc:fi', createdAt }),
			{ authors: [ROOT, ROOT, 'did:plc:stranger'], rkeys: ['did:plc:fi', 'did:plc:fi', 'did:plc:gu'] },
			(stored, given) => expect(stored).toEqual(given)
		);

		// Assert
		expect(kept > 0).toBe(true);
	});
});
