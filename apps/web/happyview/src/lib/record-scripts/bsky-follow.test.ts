import type { RecordEvent } from 'happyview:ctx';
import { describe, expect, it } from 'internal.test';
import type { Fields } from '../records';
import { keepFollow } from './bsky-follow';
import type { ManagedProject, RootReads } from './root-reads';

const ROOT = 'did:plc:root';

const DJ = 'did:plc:dj';

const HARBOUR = { uri: `at://${ROOT}/computer.localnetwork.project/harbour`, managers: [DJ, 'did:plc:codj'] };

const QUIET = { uri: `at://${ROOT}/computer.localnetwork.project/quiet`, managers: ['did:plc:same'] };

/** The root's press kits for Harbour, which reads its managers' follows, and for Quiet, which treats them like anyone. */
const KITS = [
	{ author: ROOT, project: HARBOUR.uri, readsFollows: true },
	{ author: ROOT, project: QUIET.uri, readsFollows: false }
];

const FOLLOW = { subject: 'did:plc:friend', createdAt: '2026-01-01T00:00:00.000Z' };

describe('keepFollow', () => {
	it('should keep the follows of a manager of a project whose press kit reads them, with just the subject and when', async () => {
		// Arrange
		const event = follow(DJ, { ...FOLLOW, via: { uri: 'x', cid: 'y' } });

		// Act
		const outcome = await keepFollow(event, ROOT, reads([HARBOUR, QUIET], KITS));

		// Assert
		expect(outcome).toEqual(FOLLOW);
	});

	it("should keep any of the project's managers' follows, not just one's", async () => {
		// Act
		const outcome = await keepFollow(follow('did:plc:codj', FOLLOW), ROOT, reads([HARBOUR, QUIET], KITS));

		// Assert
		expect(outcome).toEqual(FOLLOW);
	});

	it("should skip the follows of a manager whose projects' press kits treat them like anyone's", async () => {
		// Act
		const outcome = await keepFollow(follow('did:plc:same', FOLLOW), ROOT, reads([HARBOUR, QUIET], KITS));

		// Assert
		expect(outcome).toBeNull();
	});

	it("should skip the follows of an account that manages none of the root's projects", async () => {
		// Act
		const outcome = await keepFollow(follow('did:plc:stranger', FOLLOW), ROOT, reads([HARBOUR, QUIET], KITS));

		// Assert
		expect(outcome).toBeNull();
	});

	it("should find a press kit by one of the project's other managers", async () => {
		// Arrange
		const kits = [{ author: 'did:plc:codj', project: HARBOUR.uri, readsFollows: true }];

		// Act
		const outcome = await keepFollow(follow(DJ, FOLLOW), ROOT, reads([HARBOUR], kits));

		// Assert
		expect(outcome).toEqual(FOLLOW);
	});

	it('should skip a follow whose subject or time is no text', async () => {
		// Act
		const outcome = await keepFollow(follow(DJ, { subject: 7, createdAt: '2026-01-01' }), ROOT, reads([HARBOUR], KITS));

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
			const outcome = await keepFollow(event, ROOT, reads([HARBOUR], KITS));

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

/** Reads over the root's `projects` and the press `kits` written for them. */
function reads(
	projects: ManagedProject[],
	kits: { author: string; project: string; readsFollows: boolean }[]
): Pick<RootReads, 'projectsManagedBy' | 'kitReadsFollows'> {
	return {
		projectsManagedBy: async (did) => projects.filter((project) => project.managers.includes(did)),
		kitReadsFollows: async (authors, uris) => {
			// The query lists the projects in an IN (...), which Postgres refuses empty.
			if (!uris.length) throw new Error('syntax error at or near ")"');

			return kits.some((kit) => kit.readsFollows && authors.includes(kit.author) && uris.includes(kit.project));
		}
	};
}
