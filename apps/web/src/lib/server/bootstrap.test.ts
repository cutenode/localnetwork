import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SPACE_TYPE } from '#lib/nsid.ts';
import { ensureRootSpaces, ROOT_SPACE_POLICIES } from './bootstrap';
import { createTestServices, ROOT } from './testing/core';

describe('ensureRootSpaces', () => {
	let t: Awaited<ReturnType<typeof createTestServices>>;

	beforeEach(async () => {
		t = await createTestServices();
	});
	afterEach(async () => {
		vi.restoreAllMocks();
		await t.audit.idle();
		await t.db.destroy();
	});

	it('creates each root space once when two bootstraps overlap', async () => {
		const spaces = Object.values(t.spaces);

		for (const space of spaces) t.net.spaces.delete(space);

		await Promise.all([ensureRootSpaces(t.core), ensureRootSpaces(t.core)]);

		expect(spaces.filter((space) => !t.net.spaces.has(space))).toEqual([]);

		// One creation entry per space from the test setup, and one from whichever overlapping run created it.
		for (const space of spaces) expect(await t.audit.list({ action: 'system.space', subject: space })).toHaveLength(2);
	});

	it('makes the audit, moderation and staff spaces and no other', async () => {
		await ensureRootSpaces(t.core);

		const made = (await t.audit.list({ action: 'system.space' })).map((entry) => entry.summary);

		expect(new Set(made)).toEqual(
			new Set(['Created the audit space', 'Created the moderation space', 'Created the staff space'])
		);
	});

	it('closes a staff space that any signed-in account could read to staff only', async () => {
		const staff = t.net.spaces.get(t.spaces.staff)!;
		staff.policy = { ...staff.policy, publicRead: true };

		await ensureRootSpaces(t.core);

		expect(staff.policy).toEqual(ROOT_SPACE_POLICIES.staff);
		expect(await t.audit.list({ action: 'system.space', subject: t.spaces.staff })).toMatchObject([
			{
				summary: 'Corrected the staff space policies',
				changes: JSON.stringify([{ field: 'publicRead', before: 'true', after: 'false' }])
			},
			{ summary: 'Created the staff space' }
		]);
	});

	it("watches the root's performer, party and venue spaces again", async () => {
		const actor = await t.viewer('did:plc:ada');
		await t.turnOn(actor.did, 'performer');
		const spaces = [await t.sharedSpaces.create(actor, 'performer'), await t.sharedSpaces.create(actor, 'venue')];

		expect(await ensureRootSpaces(t.core)).toEqual(expect.arrayContaining(spaces));
	});

	it("still watches the rest when one kind of the root's spaces can't be listed", async () => {
		const actor = await t.viewer('did:plc:ada');
		await t.turnOn(actor.did, 'performer');

		const [performer, venue] = [
			await t.sharedSpaces.create(actor, 'performer'),
			await t.sharedSpaces.create(actor, 'venue')
		];

		const root = t.net.client(ROOT);
		const listSpaces = root.listSpaces.bind(root);
		vi.spyOn(root, 'listSpaces').mockImplementation((type) =>
			type === SPACE_TYPE.venue ? Promise.reject(new Error('PDS unreachable')) : listSpaces(type)
		);
		vi.spyOn(t.core, 'root').mockResolvedValue(root);

		const watched = await ensureRootSpaces(t.core);

		expect(watched).toContain(performer);
		expect(watched).toContain(t.spaces.staff);
		expect(watched).not.toContain(venue);
	});
});
