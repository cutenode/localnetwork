import { beforeEach, describe, expect, it } from 'internal.test';
import { deliver, type JsonObject, property, publishProject, ROOT } from '../../../lib/record-testing';

const EPK = 'computer.localnetwork.epk';

let project = '';

let fake = '';

/** A press kit for `project`, with `fields` over the defaults. */
const epk = (fields: JsonObject = {}): JsonObject => ({
	project,
	title: 'Clubs',
	access: { anyone: 'review' },
	createdAt: '2026-10-01T00:00:00.000Z',
	...fields
});

/** Delivers `did`'s press kit at `rkey`; answers with what was kept. */
const write = async (did: string, rkey: string, record: JsonObject) => (await deliver(EPK, did, rkey, record)).kept;

describe('epk record script', () => {
	beforeEach(async () => {
		project = await publishProject('3kproject', ['did:plc:dj']);
		// A project in someone else's repo doesn't make its managers count.
		fake = await publishProject('3kfake', ['did:plc:faker'], 'did:plc:stranger');
	});

	it("should keep the root's press kits of its projects as written", async () => {
		expect(await write(ROOT, 'held', epk())).toEqual({ $type: EPK, ...epk() });
	});

	it("should keep legacy press kits by the project's managers as written", async () => {
		expect(await write('did:plc:dj', 'kept', epk())).toEqual({ $type: EPK, ...epk() });
	});

	it("should skip press kits of anything but the root's projects, and by anyone else", async () => {
		// Act
		const kept = [
			await write(ROOT, 'elsewhere', epk({ project: fake })),
			await write('did:plc:nobody', 'theirs', epk()),
			await write('did:plc:faker', 'fake', epk({ project: fake })),
			await write('did:plc:dj', 'odd', epk({ project: 7 })),
			await write(ROOT, 'missing', epk({ project: `at://${ROOT}/computer.localnetwork.project/3kmissing` }))
		];

		// Assert
		expect(kept).toEqual(kept.map(() => null));
	});

	it('should remove a deleted press kit', async () => {
		// Arrange
		await write('did:plc:dj', 'gone', epk());

		// Act
		const { kept } = await deliver(EPK, 'did:plc:dj', 'gone', null);

		// Assert
		expect(kept).toBeNull();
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
