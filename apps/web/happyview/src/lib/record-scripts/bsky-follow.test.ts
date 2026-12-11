import type { RecordEvent } from 'happyview:ctx';
import { describe, expect, it } from 'internal.test';
import type { Fields } from '../records';
import { keepFollow } from './bsky-follow';

const DJ = 'did:plc:dj';

const FOLLOW = { subject: 'did:plc:friend', createdAt: '2026-01-01T00:00:00.000Z' };

/** Reads where a press kit reads the follows of the accounts `readers` lists. */
const reading = (readers: string[]) => ({ kitReadsFollows: async (did: string) => readers.includes(did) });

describe('keepFollow', () => {
	it('should keep the follows of someone a press kit reads them for, with just the subject and when', async () => {
		// Act
		const outcome = await keepFollow(follow(DJ, { ...FOLLOW, via: { uri: 'x', cid: 'y' } }), reading([DJ]));

		// Assert
		expect(outcome).toEqual(FOLLOW);
	});

	it('should skip the follows of anyone no press kit reads them for', async () => {
		// Act
		const outcome = await keepFollow(follow('did:plc:stranger', FOLLOW), reading([DJ]));

		// Assert
		expect(outcome).toBeNull();
	});

	it('should skip a follow whose subject or time is no text', async () => {
		// Act
		const outcome = await keepFollow(follow(DJ, { subject: 7, createdAt: '2026-01-01' }), reading([DJ]));

		// Assert
		expect(outcome).toBeNull();
	});

	it('should keep each field it keeps its type, whatever type a field of the record has', async () => {
		// Arrange: each field the script reads swapped for a value of every JSON type.
		const events = RETYPED.flatMap((value) => [
			follow(DJ, { ...FOLLOW, subject: value }),
			follow(DJ, { ...FOLLOW, createdAt: value })
		]);

		// Act
		const kept = [];

		for (const event of events) {
			const outcome = await keepFollow(event, reading([DJ]));

			if (outcome !== null) kept.push(outcome);
		}

		// Assert: only text ('x') gets through, as text.
		expect(kept).toEqual([
			{ ...FOLLOW, subject: 'x' },
			{ ...FOLLOW, createdAt: 'x' }
		]);
	});
});

// Helpers

/** A value of each JSON type, to put where a record has a value of another. */
const RETYPED = [null, true, 7, 'x', [], {}];

/** `did`'s follow record, as Jetstream brings it. */
function follow(did: string, record: Fields): RecordEvent<Fields> {
	return {
		action: 'create',
		uri: `at://${did}/app.bsky.graph.follow/3kfollow`,
		did,
		collection: 'app.bsky.graph.follow',
		rkey: '3kfollow',
		record
	};
}
