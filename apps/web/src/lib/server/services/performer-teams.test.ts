import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { performerUri } from '#lib/server/performer-uri.ts';
import { ForbiddenError, UserError } from '../core';
import { createTestServices, ROOT } from '../testing/core';
import { listedDj } from '../testing/performers';

const ADMIN = 'did:plc:admin';

const ADA = 'did:plc:ada';

const BO = 'did:plc:bo';

const CY = 'did:plc:cy';

describe('PerformerTeams', () => {
	let t: Awaited<ReturnType<typeof createTestServices>>;

	beforeEach(async () => {
		t = await createTestServices({ admins: [ADMIN], capable: [ADMIN, ADA, BO, CY] });
	});
	afterEach(async () => {
		await t.audit.idle();
		await t.db.destroy();
	});

	it('reads a DJ without a space as a team with no key', async () => {
		await listedDj(t, ADMIN, ADA, { name: 'Ada Lux', handle: 'ada.test' });

		expect(await t.teams.forDj(ADA)).toEqual({
			ref: { kind: 'dj', did: ADA },
			uri: performerUri(ROOT, { kind: 'dj', did: ADA }),
			kind: 'dj',
			name: 'Ada Lux',
			href: '/@ada.test',
			avatarUrl: null,
			key: null
		});
	});

	it('names a DJ without a profile by their handle', async () => {
		await t.accounts.recordLogin({
			did: BO,
			handle: 'bo.test',
			pdsUrl: null,
			grantedScope: 'atproto',
			spacesCapable: true,
			publicWrites: true
		});

		expect(await t.teams.forDj(BO)).toMatchObject({ name: '@bo.test', href: '/@bo.test', key: null });
	});

	it("starts a DJ's space the first time, and keys their team by it", async () => {
		await listedDj(t, ADMIN, ADA, { name: 'Ada' });
		const first = await t.teams.ensureDjSpace(await t.viewer(ADA), ADA);
		const space = (await t.performerRegistry.forDj(ADA))!.space;

		expect(first.key).toBe(space.split('/').at(-1));
		expect((await t.teams.ensureDjSpace(await t.viewer(ADA), ADA)).key).toBe(first.key);
	});

	it("doesn't start a DJ's space for anyone else, or before their profile has the performer section", async () => {
		await listedDj(t, ADMIN, ADA, { name: 'Ada' });

		await expect(t.teams.ensureDjSpace(await t.viewer(BO), ADA)).rejects.toThrow(ForbiddenError);
		await expect(t.teams.ensureDjSpace(await t.viewer(CY), CY)).rejects.toThrow(UserError);
	});
});
