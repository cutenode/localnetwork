import { describe, expect, it } from 'internal.test';
import { deliver, type JsonObject, LONGEST_DID, mistyped, property, ROOT } from '../../../lib/record-testing';

const SHOW = 'computer.localnetwork.show';

/** An act's performer URI: the root's listing of it. */
const ACT = `at://${ROOT}/computer.localnetwork.listing/3kact`;

/** `did`'s performer URI as a DJ: their profile. */
const profile = (did: string) => `at://${did}/computer.localnetwork.profile/self`;

/** `did`'s calendar event at `rkey`. */
const eventUri = (did: string, rkey: string) => `at://${did}/community.lexicon.calendar.event/${rkey}`;

/** A show by `did` of their own profile, announcing their event at `rkey`, with `fields` over the defaults. */
const show = (did: string, rkey: string, fields: JsonObject = {}): JsonObject => ({
	performer: profile(did),
	event: { uri: eventUri(did, rkey), cid: 'bafyreievent' },
	createdAt: '2026-10-01T00:00:00.000Z',
	...fields
});

/** Delivers `did`'s show at `rkey`, with `fields` over the defaults; answers with what was kept. */
const announce = async (did: string, rkey: string, fields: JsonObject = {}) =>
	(await deliver(SHOW, did, rkey, show(did, rkey, fields))).kept;

describe('show record script', () => {
	it("should keep a DJ's shows of their own profile, with only the performer, event and createdAt", async () => {
		// Act
		const kept = await announce('did:plc:dj', '3kkept', { name: 'Not copied', startsAt: '2027-05-01T20:00:00Z' });

		// Assert
		expect(kept).toEqual({
			performer: profile('did:plc:dj'),
			event: { uri: eventUri('did:plc:dj', '3kkept'), cid: 'bafyreievent' },
			createdAt: '2026-10-01T00:00:00.000Z'
		});
	});

	it("should skip shows of anyone but their author, and the root's shows", async () => {
		// Act
		const kept = [
			await announce('did:plc:faker', '3kfaker', { performer: profile('did:plc:dj') }),
			await announce(ROOT, '3kact', { performer: ACT }),
			await announce('did:plc:dj', '3kact', { performer: ACT }),
			await announce('did:plc:dj', '3kforeign', { performer: 'at://did:plc:dj/computer.localnetwork.listing/3kact' }),
			await announce(ROOT, '3kroot', { performer: profile(ROOT) }),
			await announce(ROOT, '3kelsewhere', { performer: 'at://did:plc:stranger/computer.localnetwork.listing/3kact' }),
			await announce('did:plc:dj', '3kother', { performer: 'at://did:plc:dj/computer.localnetwork.profile/other' }),
			await announce('did:plc:dj', '3kodd', { performer: 7 })
		];

		// Assert
		expect(kept).toEqual(kept.map(() => null));
	});

	it('should skip shows that announce any event but their own record key, or have no createdAt', async () => {
		// Act
		const kept = [
			await announce('did:plc:dj', '3kbroken', { event: 'at://did:plc:dj/x/y' }),
			await announce('did:plc:dj', '3kother', { event: { uri: eventUri('did:plc:dj', '3kelse'), cid: 'bafy' } }),
			await announce('did:plc:dj', '3kforeign', { event: { uri: eventUri('did:plc:co', '3kforeign'), cid: 'bafy' } }),
			await announce('did:plc:dj', '3kcidless', { event: { uri: eventUri('did:plc:dj', '3kcidless') } }),
			await announce('did:plc:dj', '3kundated', { createdAt: 7 })
		];

		// Assert
		expect(kept).toEqual([null, null, null, null, null]);
	});

	it('should remove a deleted show', async () => {
		// Arrange
		await announce('did:plc:dj', '3kgone');

		// Act
		const { kept } = await deliver(SHOW, 'did:plc:dj', '3kgone', null);

		// Assert
		expect(kept).toBeNull();
	});

	it('should keep the longest show its lexicon allows within the instruction limit', async () => {
		// Arrange: the longest DID, and the longest record key, which the show and its event share.
		const rkey = 's'.repeat(512);

		// Act
		const kept = await announce(LONGEST_DID, rkey);

		// Assert
		expect(kept).toEqual(show(LONGEST_DID, rkey));
	});

	it('should never fail, and keep every field of the type its lexicon gives it', async () => {
		// Act
		const kept = await property(
			521,
			SHOW,
			() => show('did:plc:dj', '3kprop1'),
			{ authors: ['did:plc:dj', 'did:plc:nobody'], rkeys: ['3kprop1', '3kprop2'] },
			(stored, given) =>
				expect(mistyped(stored, given, { performer: 'string', event: 'object', createdAt: 'string' })).toEqual([])
		);

		// Assert
		expect(kept > 0).toBe(true);
	});
});
