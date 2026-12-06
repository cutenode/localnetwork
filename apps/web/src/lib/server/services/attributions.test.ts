import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { COLLECTION } from '#lib/nsid.ts';
import { RecordValidationError, validateRecord } from '../atproto/lexicons';
import { attributionsIn } from '../testing/attributions';
import { createTestServices, ROOT } from '../testing/core';
import { recordAttribution } from './attributions';

const HOST = 'did:plc:host';

const RECORD = `at://${ROOT}/${COLLECTION.event}/3kevent`;

describe('recordAttribution', () => {
	let t: Awaited<ReturnType<typeof createTestServices>>;
	let party: string;

	beforeEach(async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(new Date('2026-11-13T12:00:00Z'));
		t = await createTestServices({ capable: [HOST] });
		party = await t.parties.start(await t.viewer(HOST), {
			basics: { name: 'Night Shift' },
			avatar: 'keep',
			publish: true
		});
	});

	afterEach(async () => {
		vi.useRealTimers();
		await t.audit.idle();
		await t.db.destroy();
	});

	it("writes a valid attribution into the identity's space as the root, stamped now", async () => {
		// Act
		const ref = await recordAttribution(t.core, party, party, {
			record: RECORD,
			action: 'update',
			via: 'root',
			author: HOST
		});

		// Assert
		const record = await (
			await t.core.root()
		).getSpaceRecord({
			space: party,
			repo: ROOT,
			collection: COLLECTION.attribution,
			rkey: ref.uri.slice(ref.uri.lastIndexOf('/') + 1)
		});

		expect(ref.uri).toContain(party.replace('at://', ''));
		expect(record?.value).toEqual({
			$type: COLLECTION.attribution,
			identity: party,
			entry: { $type: `${COLLECTION.attribution}#write`, record: RECORD, action: 'update', via: 'root', author: HOST },
			createdAt: '2026-11-13T12:00:00.000Z'
		});
		expect(() => validateRecord(COLLECTION.attribution, record?.value ?? {})).not.toThrow();
	});

	it("refuses an entry the lexicon doesn't hold, and writes nothing", async () => {
		// Arrange: starting the party attributed its own writes.
		const before = await attributionsIn(t.core, party);

		// Act
		const written = recordAttribution(t.core, party, party, {
			record: 'not a uri',
			action: 'update',
			via: 'root',
			author: HOST
		});

		// Assert
		await expect(written).rejects.toThrow(RecordValidationError);
		expect(await attributionsIn(t.core, party)).toEqual(before);
	});
});
