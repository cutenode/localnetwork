import type { RecordEvent } from 'happyview:ctx';
import { describe, expect, it } from 'internal.test';
import type { Fields } from '../records';
import { keepRsvp } from './calendar-rsvp';

const ROOT = 'did:plc:root';

const SUBJECT = { uri: `at://${ROOT}/community.lexicon.calendar.event/3mwinter`, cid: 'bafyreicopy' };

const GOING = 'community.lexicon.calendar.rsvp#going';

describe('keepRsvp', () => {
	it("should keep an RSVP to one of the root's calendar events with just the event and the answer", () => {
		// Arrange
		const event = rsvp({ subject: SUBJECT, status: GOING, note: 'see you' });

		// Act
		const outcome = keepRsvp(event, ROOT);

		// Assert
		expect(outcome).toEqual({ subject: SUBJECT, status: GOING });
	});

	it("should skip an RSVP to another account's event", () => {
		// Arrange
		const event = rsvp({ subject: { ...SUBJECT, uri: 'at://did:plc:dj/community.lexicon.calendar.event/3mwinter' } });

		// Act, Assert
		expect(keepRsvp(event, ROOT)).toBeNull();
	});

	it('should skip an RSVP to an event of an account whose DID starts with the root one', () => {
		// Arrange
		const event = rsvp({ subject: { ...SUBJECT, uri: `at://${ROOT}x/community.lexicon.calendar.event/3mwinter` } });

		// Act, Assert
		expect(keepRsvp(event, ROOT)).toBeNull();
	});

	it("should skip an RSVP to another of the root's collections", () => {
		// Arrange
		const event = rsvp({ subject: { ...SUBJECT, uri: `at://${ROOT}/computer.localnetwork.show/3mwinter` } });

		// Act, Assert
		expect(keepRsvp(event, ROOT)).toBeNull();
	});

	it('should skip an RSVP whose subject has no CID, is only a URI, or whose answer is no text', () => {
		// Arrange
		const events = [
			rsvp({ subject: { uri: SUBJECT.uri } }),
			rsvp({ subject: SUBJECT.uri }),
			rsvp({ subject: SUBJECT, status: 7 })
		];

		// Act
		const outcomes = events.map((event) => keepRsvp(event, ROOT));

		// Assert
		expect(outcomes).toEqual([null, null, null]);
	});

	it('should keep each field it keeps its type, whatever type a field of the record has', () => {
		// Arrange: each field the script reads swapped for a value of every JSON type.
		const events = RETYPED.flatMap((value) => [
			rsvp({ subject: value }),
			rsvp({ status: value }),
			rsvp({ subject: { ...SUBJECT, uri: value } }),
			rsvp({ subject: { ...SUBJECT, cid: value } })
		]);

		// Act
		const kept = events.flatMap((event) => {
			const outcome = keepRsvp(event, ROOT);

			return outcome === null ? [] : [outcome];
		});

		// Assert: only text ('x') gets through, as text, and a URI swapped for it no longer names the root's event.
		expect(kept).toEqual([
			{ subject: SUBJECT, status: 'x' },
			{ subject: { ...SUBJECT, cid: 'x' }, status: GOING }
		]);
	});
});

// Helpers

/** A value of each JSON type, to put where a record has a value of another. */
const RETYPED = [null, true, 7, 'x', [], {}];

/** A fan's RSVP to the root's event, with `fields` over a valid one. */
function rsvp(fields: Fields): RecordEvent<Fields> {
	return {
		action: 'create',
		uri: 'at://did:plc:fan/community.lexicon.calendar.rsvp/3krsvp',
		did: 'did:plc:fan',
		collection: 'community.lexicon.calendar.rsvp',
		rkey: '3krsvp',
		record: { subject: SUBJECT, status: GOING, ...fields }
	};
}
