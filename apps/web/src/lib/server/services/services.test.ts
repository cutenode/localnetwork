import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ForbiddenError, UserError } from '../core';
import { createTestServices } from '../testing/core';

const ADMIN = 'did:plc:admin';

const MOD = 'did:plc:mod';

const DJ = 'did:plc:dj';

describe('services', () => {
	let t: Awaited<ReturnType<typeof createTestServices>>;

	beforeEach(async () => {
		t = await createTestServices({ admins: [ADMIN], capable: [ADMIN, MOD, DJ] });
		await t.staff.grant(await t.viewer(ADMIN), MOD, 'moderator');
	});
	afterEach(async () => {
		await t.audit.idle();
		await t.db.destroy();
	});

	describe('StaffService', () => {
		it('grants, lists, and revokes roles with safety rails', async () => {
			const admin = await t.viewer(ADMIN);
			expect(await t.staff.roles(ADMIN)).toEqual(['admin']);
			expect(await t.staff.roles(MOD)).toEqual(['moderator']);
			const members = await t.staff.list();
			expect(members.map((m) => [m.did, m.role, m.bootstrap])).toEqual([
				[ADMIN, 'admin', true],
				[MOD, 'moderator', false]
			]);
			expect(t.net.spaces.get(t.spaces.audit)?.members.get(MOD)).toEqual({ read: true, write: true });
			await expect(t.staff.grant(await t.viewer(MOD), DJ, 'admin')).rejects.toBeInstanceOf(ForbiddenError);
			await expect(t.staff.grant(admin, ADMIN, 'moderator')).rejects.toBeInstanceOf(UserError);
			await expect(t.staff.revoke(admin, ADMIN)).rejects.toThrow(/ADMIN_DIDS/);
			await expect(t.staff.revoke(admin, DJ)).rejects.toThrow(/not staff/);
			await t.staff.revoke(admin, MOD);
			expect(await t.staff.roles(MOD)).toEqual([]);
			expect(t.net.spaces.get(t.spaces.moderation)?.members.has(MOD)).toBe(false);
			expect((await t.audit.list({ action: 'role' })).map((e) => e.action)).toEqual(['role.revoke', 'role.grant']);
		});
	});
});
