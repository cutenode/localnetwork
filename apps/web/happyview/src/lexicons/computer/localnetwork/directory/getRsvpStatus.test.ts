// RSVPs are another authority's records, which the test runner can't deliver (it fires triggers only for the project's
// own lexicons), so the db library answers from data here: first the event's RSVPs, then the asking account's.
import { describe, expect, it, test } from 'internal.test';

const QUERY = 'computer.localnetwork.directory.getRsvpStatus';

const EVENT = 'at://did:plc:root/community.lexicon.calendar.event/3lbx2kq7aaa2c';

const GOING = 'community.lexicon.calendar.rsvp#going';

const INTERESTED = 'community.lexicon.calendar.rsvp#interested';

describe(QUERY, () => {
	it('should count each account once, by its latest RSVP to the event', async () => {
		// Arrange
		mockRsvps(
			[
				rsvp('did:plc:alice', '3lbx2kq7bbb2c', INTERESTED),
				rsvp('did:plc:alice', '3lbx2kq7ccc2c', GOING),
				rsvp('did:plc:bob', '3lbx2kq7eee2c', INTERESTED),
				rsvp('did:plc:bob', '3lbx2kq7ddd2c', GOING),
				rsvp('did:plc:carol', '3lbx2kq7fff2c', 'community.lexicon.calendar.rsvp#notgoing')
			],
			[]
		);

		// Act
		const response = await test.query(QUERY, { subject: EVENT });

		// Assert
		expect(response).toEqual({ status: 200, body: { going: 1, interested: 1, rsvps: [] } });
	});

	it("should read every page of the event's RSVPs", async () => {
		// Arrange
		test.mock('happyview.db', {
			records: [
				{ records: [rsvp('did:plc:alice', '3lbx2kq7bbb2c', GOING)], cursor: 'next' },
				{ records: [rsvp('did:plc:bob', '3lbx2kq7ccc2c', GOING)] }
			]
		});

		// Act
		const response = await test.query(QUERY, { subject: EVENT });

		// Assert
		expect(response.body).toMatchObject({ going: 2 });
	});

	it("should list the asking account's RSVPs to the event in the order they were written", async () => {
		// Arrange
		const later = rsvp('did:plc:dana', '3lbx2kq7hhh2c', GOING);
		const earlier = rsvp('did:plc:dana', '3lbx2kq7ggg2c', INTERESTED);
		mockRsvps([later, earlier], [later, earlier]);

		// Act
		const response = await test.query(QUERY, { subject: EVENT, actor: 'did:plc:dana' });

		// Assert
		expect(response.body).toMatchObject({
			rsvps: [
				{ uri: earlier.uri, status: INTERESTED },
				{ uri: later.uri, status: GOING }
			]
		});
	});
});

// Helpers

type Rsvp = { uri: string; did: string; collection: string; rkey: string; record: { [key: string]: Json } };

/** `did`'s RSVP to the event, as the RSVP record script keeps it. */
function rsvp(did: string, rkey: string, status: string): Rsvp {
	const collection = 'community.lexicon.calendar.rsvp';

	return {
		uri: `at://${did}/${collection}/${rkey}`,
		did,
		collection,
		rkey,
		record: { subject: { uri: EVENT, cid: 'bafyreievent' }, status }
	};
}

/** The db library's answers: the event's RSVPs on one page, then the asking account's. */
function mockRsvps(event: Rsvp[], mine: Rsvp[]) {
	test.mock('happyview.db', { records: [{ records: event }, { records: mine }] });
}
