import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { COLLECTION } from '#lib/nsid.ts';
import { performerUri } from '#lib/server/performer-uri.ts';
import { sharedSpace } from '../atproto/spaces';
import { createTestServices, ROOT } from '../testing/core';
import { listedDj } from '../testing/performers';

const ADMIN = 'did:plc:admin';

const ADA = 'did:plc:ada';

const BO = 'did:plc:bo';

const CY = 'did:plc:cy';

const DEE = 'did:plc:dee';

describe('PerformerService', () => {
	let t: Awaited<ReturnType<typeof createTestServices>>;

	beforeEach(async () => {
		t = await createTestServices({ admins: [ADMIN], capable: [ADMIN, ADA, BO, CY, DEE] });
	});
	afterEach(async () => {
		await t.audit.idle();
		await t.db.destroy();
	});

	const skeyOf = (space: string) => space.split('/').at(-1)!;

	/**
	 * An act `starter` starts, once their performer sections are on (only a DJ is an act's member), with `people` staff
	 * add after them, by its space, key and performer URI.
	 */
	const startAct = async (starter: string, people: { did: string; role: string; hidden?: boolean }[] = []) => {
		await t.turnOn(starter, 'performer');
		const space = await t.sharedSpaces.createAct(await t.viewer(starter), { form: 'duo', basics: { name: 'Crew' } });

		for (const person of people) await t.sharedSpaces.addPerson(await t.viewer(ADMIN), space, person);
		const skey = skeyOf(space);

		return { space, skey, uri: performerUri(ROOT, { kind: 'act', skey }) };
	};

	it('finds an act by the URI that names it and its space key', async () => {
		const { space, uri } = await startAct(ADA);
		const act = await t.performerRegistry.byUri(uri);

		expect(act).toMatchObject({ kind: 'act', uri, space, act: { form: 'duo', basics: { name: 'Crew' } } });
		expect(await t.performerRegistry.byKey(skeyOf(space))).toEqual(act);
		expect(await t.performerRegistry.byKey('nobody')).toBeNull();
		// A listing in anyone else's repo names nothing.
		expect(await t.performerRegistry.byUri(`at://${BO}/${COLLECTION.listing}/${skeyOf(space)}`)).toBeNull();
	});

	it("finds a DJ's own space by their profile's URI, and never one for an unclaimed DJ", async () => {
		await listedDj(t, ADMIN, ADA, { name: 'Ada' });
		const space = await t.sharedSpaces.createDj(await t.viewer(ADA), ADA);
		const uri = performerUri(ROOT, { kind: 'dj', did: ADA });

		expect(await t.performerRegistry.forDj(ADA)).toMatchObject({ kind: 'dj', uri, space, did: ADA, formerly: [] });
		expect(await t.performerRegistry.byUri(uri)).toMatchObject({ kind: 'dj', space });
		expect(await t.performerRegistry.forDj(BO)).toBeNull();
		expect(await t.performerRegistry.byRef({ kind: 'unclaimed', rkey: '3kdj' })).toBeNull();
	});

	it('lists who holds a capability, leaving hidden people out unless asked for', async () => {
		const act = await startAct(ADA, [
			{ did: BO, role: 'manager', hidden: true },
			{ did: CY, role: 'manager' }
		]);

		const ref = { kind: 'act' as const, skey: act.skey };

		expect(await t.performerRegistry.holders(ref, 'bookings.answer')).toEqual([ADA, CY]);
		expect(await t.performerRegistry.holders(ref, 'bookings.answer', { hidden: true })).toEqual([ADA, BO, CY]);
		expect(await t.performerRegistry.holders(ref, 'people.manage')).toEqual([ADA]);
		expect(await t.performerRegistry.holders({ kind: 'act', skey: 'nothing' }, 'page.edit')).toEqual([]);
		expect(await t.performerRegistry.holders({ kind: 'unclaimed', rkey: '3kdj' }, 'page.edit')).toEqual([]);
	});

	it('counts a DJ as holding every capability for themselves, with or without a space', async () => {
		await listedDj(t, ADMIN, ADA, { name: 'Ada' });
		const space = await t.sharedSpaces.createDj(await t.viewer(ADA), ADA);
		await t.sharedSpaces.addPerson(await t.viewer(ADMIN), space, { did: CY, role: 'manager' });

		expect(await t.performerRegistry.holders({ kind: 'dj', did: ADA }, 'shows.manage')).toEqual([ADA, CY]);
		expect(await t.performerRegistry.holders({ kind: 'dj', did: BO }, 'shows.manage')).toEqual([BO]);
	});

	describe('who answers inquiries', () => {
		it("sends a DJ's to them, and to the people in their space who answer bookings", async () => {
			await listedDj(t, ADMIN, ADA, { name: 'Ada' });

			expect(await t.performerRegistry.answerers({ kind: 'dj', did: ADA })).toEqual([{ did: ADA, role: 'performer' }]);

			const space = await t.sharedSpaces.createDj(await t.viewer(ADA), ADA);
			await t.sharedSpaces.addPerson(await t.viewer(ADMIN), space, { did: BO, role: 'manager' });

			expect(await t.performerRegistry.answerers({ kind: 'dj', did: ADA })).toEqual([
				{ did: ADA, role: 'performer' },
				{ did: BO, role: 'manager' }
			]);
		});

		it('sends nothing for an act or an unclaimed DJ', async () => {
			const act = await startAct(ADA, [{ did: BO, role: 'manager' }]);

			expect(await t.performerRegistry.answerers({ kind: 'act', skey: act.skey })).toEqual([]);
			expect(await t.performerRegistry.answerers({ kind: 'unclaimed', rkey: '3kdj' })).toEqual([]);
		});
	});

	it('names DJs by their profile, leaving out acts and what it does not know', async () => {
		const ada = await listedDj(t, ADMIN, ADA, { name: 'Ada Lux', handle: 'ada.test' });
		const act = await startAct(BO);
		const nobody = performerUri(ROOT, { kind: 'act', skey: 'gone' });
		const links = await t.performerRegistry.links([ada, act.uri, nobody, 'not a uri']);

		expect([...links.values()]).toEqual([
			{ uri: ada, kind: 'dj', name: 'Ada Lux', href: '/@ada.test', avatarUrl: null }
		]);
		expect(await t.performerRegistry.link(act.uri)).toBeNull();
	});

	it('names a DJ by their alias, and one without a profile by their account', async () => {
		const ada = await listedDj(t, ADMIN, ADA, { name: 'Ada Lux', handle: 'ada.test', alias: 'Zephyr' });
		const dee = performerUri(ROOT, { kind: 'dj', did: DEE });
		const links = await t.performerRegistry.links([ada, dee]);

		expect(links.get(ada)?.name).toBe('Zephyr');
		expect(links.get(dee)?.name).toBe('did:plc:dee');
	});

	it("gives the public name of a DJ, but never an act's", async () => {
		const ada = await listedDj(t, ADMIN, ADA, { name: 'Ada Lux' });
		const act = await startAct(BO);
		await t.sharedSpaces.setListed(await t.viewer(ADMIN), act.space, true);

		expect(await t.performerRegistry.publicName(ada)).toBe('Ada Lux');
		expect(await t.performerRegistry.publicName(act.uri)).toBeNull();
	});

	it("knows who performs here: listed DJs, DJs with a space, and everyone in a DJ's space", async () => {
		await listedDj(t, ADMIN, ADA, { name: 'Ada' });
		const space = await t.sharedSpaces.createDj(await t.viewer(ADA), ADA);
		await t.sharedSpaces.addPerson(await t.viewer(ADMIN), space, { did: CY, role: 'manager', hidden: true });

		expect((await t.performerRegistry.people()).sort()).toEqual([ADA, CY].sort());
		expect(await t.performerRegistry.isPerformer(CY)).toBe(true);
		expect(await t.performerRegistry.isPerformer(DEE)).toBe(false);
	});

	it('tells DJs who share a name apart by their handle, and nothing else on offer', async () => {
		const ada = await listedDj(t, ADMIN, ADA, { name: 'Crew', handle: 'ada.test' });
		const bo = await listedDj(t, ADMIN, BO, { name: 'crew', handle: 'bo.test' });
		const cy = await listedDj(t, ADMIN, CY, { name: 'Solo', handle: 'cy.test' });
		const gone = performerUri(ROOT, { kind: 'act', skey: '3kgone' });

		expect(
			await t.performerRegistry.withDetails([
				{ uri: ada, name: 'Crew' },
				{ uri: bo, name: 'crew' },
				{ uri: cy, name: 'Solo' },
				{ uri: gone, name: 'Crew' }
			])
		).toEqual([
			{ uri: ada, name: 'Crew', detail: '@ada.test' },
			{ uri: bo, name: 'crew', detail: '@bo.test' },
			{ uri: cy, name: 'Solo' },
			{ uri: gone, name: 'Crew' }
		]);
	});

	it('leaves out an act indexed with a subject this version of the site cannot read, as after a rollback', async () => {
		const at = '2026-10-01T00:00:00.000Z';
		const space = sharedSpace(ROOT, 'performer', '3knewer');

		await t.db
			.insertInto('performer')
			.values({
				spaceUri: space,
				skey: '3knewer',
				kind: 'act',
				did: null,
				record: JSON.stringify({ subject: { $type: `${COLLECTION.performer}#collective`, name: 'Newer' } }),
				formerly: '[]',
				cid: 'bafynewer',
				updatedAt: at
			})
			.execute();

		expect(await t.performerRegistry.byKey('3knewer')).toBeNull();
	});
});
