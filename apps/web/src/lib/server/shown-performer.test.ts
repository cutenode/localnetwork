import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { shownByRef } from './shown-performer';
import { createTestServices } from './testing/core';

describe('shownByRef', () => {
	let t: Awaited<ReturnType<typeof createTestServices>>;

	beforeEach(async () => {
		t = await createTestServices();
	});
	afterEach(async () => {
		await t.audit.idle();
		await t.db.destroy();
	});

	it('is null for a DJ without a profile', async () => {
		expect(await shownByRef(t, { kind: 'dj', did: 'did:plc:noprofilenoprofilenopro' })).toBeNull();
	});
});
