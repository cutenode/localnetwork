import { beforeEach, describe, expect, it } from 'internal.test';
import { deliver, type JsonObject, mistyped, property, publishProject, ROOT } from '../../../lib/record-testing';

const FOLLOW = 'computer.localnetwork.follow';

const PROFILE = 'computer.localnetwork.profile';

const createdAt = '2026-10-01T00:00:00.000Z';

const mara = `at://did:plc:mara/${PROFILE}/self`;

let project = '';

let fake = '';

/** Delivers `did`'s follow of `subject` at `rkey`, with `fields` over the defaults; answers with what was kept. */
const follow = async (did: string, rkey: string, subject: Json, fields: JsonObject = {}) =>
	(await deliver(FOLLOW, did, rkey, { subject, createdAt, ...fields })).kept;

describe('follow record script', () => {
	beforeEach(async () => {
		project = await publishProject('3kproject', ['did:plc:mara']);
		fake = await publishProject('3kfake', [], 'did:plc:stranger');
		await deliver(PROFILE, 'did:plc:mara', 'self', {
			basics: { name: 'Mara' },
			createdAt: '2026-01-01T00:00:00.000Z',
			updatedAt: '2026-01-01T00:00:00.000Z'
		});
	});

	it("should keep follows of the root's projects with only the subject and when", async () => {
		expect(await follow('did:plc:fan', '3kproject', project, { via: 'search' })).toEqual({
			subject: project,
			createdAt
		});
	});

	it('should keep follows of profiles the directory keeps', async () => {
		expect(await follow('did:plc:fan', '3kprofile', mara)).toEqual({ subject: mara, createdAt });
	});

	it('should skip follows of anything else, of your own profile, and without a time', async () => {
		// Act
		const kept = [
			await follow('did:plc:fan', '3kfake', fake),
			await follow('did:plc:mara', '3kself', mara),
			await follow('did:plc:fan', '3knobody', `at://did:plc:nobody/${PROFILE}/self`),
			await follow('did:plc:fan', '3kother', `at://did:plc:mara/${PROFILE}/other`),
			await follow('did:plc:fan', '3kmissing', `at://${ROOT}/computer.localnetwork.project/3kmissing`),
			await follow('did:plc:fan', '3kodd', 7),
			await follow('did:plc:fan', '3kundated', project, { createdAt: 20261001 })
		];

		// Assert
		expect(kept).toEqual(kept.map(() => null));
	});

	it('should remove an unfollow', async () => {
		// Arrange
		await follow('did:plc:fan', '3kgone', project);

		// Act
		const { kept } = await deliver(FOLLOW, 'did:plc:fan', '3kgone', null);

		// Assert
		expect(kept).toBeNull();
	});

	it('should never fail, and keep every field of the type its lexicon gives it', async () => {
		// Act
		const kept = await property(
			521,
			FOLLOW,
			(random) => ({ subject: random() < 0.5 ? project : mara, createdAt }),
			{ authors: ['did:plc:fan', 'did:plc:mara'], rkeys: ['3kprop1', '3kprop2'] },
			(stored, given) => expect(mistyped(stored, given, { subject: 'string', createdAt: 'string' })).toEqual([])
		);

		// Assert
		expect(kept > 0).toBe(true);
	});
});
