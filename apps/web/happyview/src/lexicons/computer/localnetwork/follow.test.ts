import { beforeEach, describe, expect, it } from 'internal.test';
import { deliver, type JsonObject, LONGEST_DID, mistyped, property, ROOT } from '../../../lib/record-testing';

const FOLLOW = 'computer.localnetwork.follow';

const PROFILE = 'computer.localnetwork.profile';

const LISTING = 'computer.localnetwork.listing';

const createdAt = '2026-10-01T00:00:00.000Z';

const mara = `at://did:plc:mara/${PROFILE}/self`;

let act = '';

let party = '';

let venue = '';

let fake = '';

/** Delivers `did`'s follow of `subject` at `rkey`, with `fields` over the defaults; answers with what was kept. */
const follow = async (did: string, rkey: string, subject: Json, fields: JsonObject = {}) =>
	(await deliver(FOLLOW, did, rkey, { subject, createdAt, ...fields })).kept;

/** Delivers `did`'s listing of `kind` at `rkey`; answers with its URI. */
const list = async (did: string, rkey: string, kind: string) =>
	(await deliver(LISTING, did, rkey, { kind, name: 'Late', people: [], updatedAt: createdAt })).uri;

describe('follow record script', () => {
	beforeEach(async () => {
		act = await list(ROOT, '3kact', 'act');
		party = await list(ROOT, '3kparty', 'party');
		venue = await list(ROOT, '3kvenue', 'venue');
		// A listing in someone else's repo isn't kept, so it can't be followed.
		fake = await list('did:plc:stranger', '3kfake', 'party');
		await deliver(PROFILE, 'did:plc:mara', 'self', {
			basics: { name: 'Mara' },
			createdAt: '2026-01-01T00:00:00.000Z',
			updatedAt: '2026-01-01T00:00:00.000Z'
		});
	});

	it("should keep follows of the root's listed parties with only the subject and when", async () => {
		expect(await follow('did:plc:fan', '3kparty', party, { via: 'search' })).toEqual({ subject: party, createdAt });
	});

	it('should keep follows of profiles the directory keeps', async () => {
		expect(await follow('did:plc:fan', '3kprofile', mara)).toEqual({ subject: mara, createdAt });
	});

	it('should skip follows of acts, venues, anything else, your own profile, and without a time', async () => {
		// Act
		const kept = [
			await follow('did:plc:fan', '3kact', act),
			await follow('did:plc:fan', '3kvenue', venue),
			await follow('did:plc:fan', '3kfake', fake),
			await follow('did:plc:mara', '3kself', mara),
			await follow('did:plc:fan', '3knobody', `at://did:plc:nobody/${PROFILE}/self`),
			await follow('did:plc:fan', '3kother', `at://did:plc:mara/${PROFILE}/other`),
			await follow('did:plc:fan', '3kmissing', `at://${ROOT}/${LISTING}/3kmissing`),
			await follow('did:plc:fan', '3kodd', 7),
			await follow('did:plc:fan', '3kundated', party, { createdAt: 20261001 })
		];

		// Assert
		expect(kept).toEqual(kept.map(() => null));
	});

	it('should remove an unfollow', async () => {
		// Arrange
		await follow('did:plc:fan', '3kgone', party);

		// Act
		const { kept } = await deliver(FOLLOW, 'did:plc:fan', '3kgone', null);

		// Assert
		expect(kept).toBeNull();
	});

	it('should keep follows of the longest profile and listing URIs within the instruction limit', async () => {
		// Arrange: a profile under the longest DID, and a party listing at the longest record key.
		await deliver(PROFILE, LONGEST_DID, 'self', {
			basics: { name: 'Mo' },
			createdAt: '2026-01-01T00:00:00.000Z',
			updatedAt: '2026-01-01T00:00:00.000Z'
		});
		const profile = `at://${LONGEST_DID}/${PROFILE}/self`;
		const listing = await list(ROOT, 'p'.repeat(512), 'party');

		// Act
		const kept = [
			await follow('did:plc:fan', '3klongprofile', profile),
			await follow('did:plc:fan', '3klong', listing)
		];

		// Assert
		expect(kept).toEqual([
			{ subject: profile, createdAt },
			{ subject: listing, createdAt }
		]);
	});

	it('should never fail, and keep every field of the type its lexicon gives it', async () => {
		// Act
		const kept = await property(
			521,
			FOLLOW,
			(random) => ({ subject: random() < 0.5 ? party : mara, createdAt }),
			{ authors: ['did:plc:fan', 'did:plc:mara'], rkeys: ['3kprop1', '3kprop2'] },
			(stored, given) => expect(mistyped(stored, given, { subject: 'string', createdAt: 'string' })).toEqual([])
		);

		// Assert
		expect(kept > 0).toBe(true);
	});
});
