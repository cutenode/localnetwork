import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { performerUri } from '#lib/server/performer-uri.ts';
import { backstageSpace } from '../atproto/spaces';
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

	it('reads a DJ without a space as a team of one', async () => {
		const uri = await listedDj(t, ADMIN, ADA, { name: 'Ada Lux', handle: 'ada.test' });

		expect(await t.teams.byUri(uri)).toEqual({
			ref: { kind: 'dj', did: ADA },
			uri,
			kind: 'dj',
			name: 'Ada Lux',
			href: '/@ada.test',
			avatarUrl: null,
			key: null,
			draftSpace: null,
			managers: [ADA],
			mixes: []
		});
	});

	it("starts a DJ's space the first time, keys their drafts by it, and adds who manages their press kits", async () => {
		await listedDj(t, ADMIN, ADA, { name: 'Ada' });
		const first = await t.teams.ensureDjSpace(await t.viewer(ADA), ADA);
		const space = (await t.performerRegistry.forDj(ADA))!.space;
		await t.sharedSpaces.addPerson(await t.viewer(ADMIN), space, { did: BO, role: 'manager', hidden: true });

		expect(first.key).toBe(space.split('/').at(-1));
		expect(first.draftSpace).toBe(backstageSpace(ROOT, first.key!));
		expect((await t.teams.ensureDjSpace(await t.viewer(ADA), ADA)).key).toBe(first.key);
		expect((await t.teams.forDj(ADA)).managers).toEqual([ADA, BO]);
		expect((await t.teams.managedBy(BO)).map((team) => team.ref)).toEqual([
			{ kind: 'dj', did: BO },
			{ kind: 'dj', did: ADA }
		]);
	});

	it("starts a DJ's backstage with their space, before any draft, for them and who manages their press kits", async () => {
		await listedDj(t, ADMIN, ADA, { name: 'Ada' });
		const { draftSpace } = await t.teams.ensureDjSpace(await t.viewer(ADA), ADA);
		const access = () => Object.fromEntries(t.net.spaces.get(draftSpace!)?.members ?? []);

		expect(access()).toEqual({ [ADA]: { read: true, write: true } });

		const space = (await t.performerRegistry.forDj(ADA))!.space;
		await t.sharedSpaces.addPerson(await t.viewer(ADMIN), space, { did: BO, role: 'manager' });

		expect(access()).toEqual({ [ADA]: { read: true, write: true }, [BO]: { read: true, write: true } });
	});

	it("doesn't start a DJ's space for anyone else, or before their profile has the performer section", async () => {
		await listedDj(t, ADMIN, ADA, { name: 'Ada' });

		await expect(t.teams.ensureDjSpace(await t.viewer(BO), ADA)).rejects.toThrow(ForbiddenError);
		await expect(t.teams.ensureDjSpace(await t.viewer(CY), CY)).rejects.toThrow(UserError);
	});

	it('reads no team for an act or an unclaimed DJ', async () => {
		await t.turnOn(ADA, 'performer');
		const space = await t.sharedSpaces.createAct(await t.viewer(ADA), { form: 'duo', basics: { name: 'Night Crew' } });
		await t.sharedSpaces.addPerson(await t.viewer(ADMIN), space, { did: BO, role: 'manager' });

		expect(await t.teams.byUri(performerUri(ROOT, { kind: 'act', skey: space.split('/').at(-1)! }))).toBeNull();
		expect(await t.teams.byUri(performerUri(ROOT, { kind: 'unclaimed', rkey: '3kdj' }))).toBeNull();
		expect((await t.teams.managedBy(BO)).map((team) => team.ref)).toEqual([{ kind: 'dj', did: BO }]);
	});

	it('lets only the people who hold a capability act, hidden ones too, and staff no more than anyone', async () => {
		await listedDj(t, ADMIN, ADA, { name: 'Ada' });
		const team = await t.teams.ensureDjSpace(await t.viewer(ADA), ADA);
		const space = (await t.performerRegistry.forDj(ADA))!.space;
		await t.sharedSpaces.addPerson(await t.viewer(ADMIN), space, { did: BO, role: 'manager', hidden: true });

		expect((await t.teams.assertActs(await t.viewer(BO), team, 'presskits.manage')).managers).toEqual([ADA, BO]);
		await expect(t.teams.assertActs(await t.viewer(BO), team, 'people.manage')).rejects.toThrow(ForbiddenError);
		await expect(t.teams.assertActs(await t.viewer(ADMIN), team, 'presskits.manage')).rejects.toThrow(ForbiddenError);
	});
});
