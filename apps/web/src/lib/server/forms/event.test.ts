import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IdentityResolver } from '../atproto/identity';
import { silentLogger } from '../logger';
import { unclaimedDjUri } from '../services/unclaimed-djs';
import { createTestServices, ROOT } from '../testing/core';
import { parseEventForm } from './event';

const UNCLAIMED = 'https://localnetwork.test/dj/abcdefghijklm';

const formOf = (entries: [string, string | File][]) => {
	const form = new FormData();

	for (const [name, value] of entries) form.append(name, value);

	return form;
};

describe('parseEventForm', () => {
	let t: Awaited<ReturnType<typeof createTestServices>>;

	// Neither form names anyone by handle, so nothing is resolved.
	const app = () => ({
		...t,
		identity: new IdentityResolver({ plcUrl: 'https://plc.test', allowPrivateNetwork: false, logger: silentLogger })
	});

	beforeEach(async () => {
		t = await createTestServices();
	});
	afterEach(async () => {
		await t.audit.idle();
		await t.db.destroy();
	});

	it('skips a lineup row sent as a file, and reads a set time sent as a file as none', async () => {
		const form = formOf([
			['name', 'Winter Opening'],
			['performer', new File(['x'], 'performer.txt')],
			['setStart', '23:00'],
			['setEnd', '01:00'],
			['performer', UNCLAIMED],
			['setStart', new File(['x'], 'start.txt')],
			['setEnd', '']
		]);

		expect((await parseEventForm(app(), form)).lineup).toEqual([
			{ performer: unclaimedDjUri(ROOT, UNCLAIMED), start: undefined, end: undefined }
		]);
	});

	it('lets a lookup that fails for another reason than a missing act fail the save', async () => {
		vi.spyOn(t.performerRegistry, 'byKey').mockRejectedValue(new Error('index unreachable'));

		const form = formOf([
			['name', 'Winter Opening'],
			['performer', 'https://localnetwork.test/act/3neon/neon-tide']
		]);

		await expect(parseEventForm(app(), form)).rejects.toThrow('index unreachable');
	});
});
