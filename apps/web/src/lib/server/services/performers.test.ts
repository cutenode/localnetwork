import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { COLLECTION } from '#lib/nsid.ts';
import type { PerformerResult } from '#lib/types.ts';
import { createTestServices } from '../testing/core';
import { liftedLabel, takedownLabel } from '../testing/labels';
import { BERLIN, givePoint, listedDj } from '../testing/performers';

const ADMIN = 'did:plc:admin';

const DJ = 'did:plc:dj';

/** A DJ whose profile the directory keeps but the profile lexicon doesn't allow. */
const LONG_NAME = 'did:plc:longname';

/** Who a result is, by their DID. */
const who = (item: PerformerResult) => item.dj.profile.did;

describe('PerformerSearch', () => {
	let t: Awaited<ReturnType<typeof createTestServices>>;

	beforeEach(async () => {
		t = await createTestServices({ admins: [ADMIN], capable: [ADMIN, DJ, LONG_NAME] });
		await givePoint(t, BERLIN);
		await listedDj(t, ADMIN, DJ, { name: 'Neon', handle: 'dj.test' });
		await t.net.client(LONG_NAME).putRecord({
			collection: COLLECTION.profile,
			rkey: 'self',
			record: {
				$type: COLLECTION.profile,
				basics: { name: 'n'.repeat(65), location: BERLIN },
				performer: {},
				createdAt: '2026-10-30T00:00:00.000Z',
				updatedAt: '2026-10-30T00:00:00.000Z'
			}
		});
		await t.djListings.list(await t.viewer(ADMIN), LONG_NAME);
	});
	afterEach(async () => {
		await t.audit.idle();
		await t.db.destroy();
	});

	it('finds listed DJs, with each DJ handle, leaving out what the lexicons refuse', async () => {
		const { items, total } = await t.performers.search({ sort: 'name' });

		expect(total).toBe(2);
		expect(items).toMatchObject([{ kind: 'dj', dj: { profile: { did: DJ }, handle: 'dj.test', genres: ['techno'] } }]);
		expect(items).toHaveLength(1);
		expect(items[0]).not.toHaveProperty('dj.distanceKm');
	});

	it('gives each DJ a distance from a place searched near', async () => {
		const { items } = await t.performers.search({ near: { lat: 52.52, lng: 13.405 }, radiusKm: 50 });

		expect(items.map((item) => item.dj.distanceKm)).toEqual([0]);
	});

	it('ranks listed DJs for a show, as the same results Find DJs gives', async () => {
		const matches = await t.performers.match({
			genres: ['techno'],
			location: { lat: 52.52, lng: 13.405 },
			radiusKm: 50
		});

		expect(matches.map((match) => who(match.candidate))).toEqual([DJ]);
		expect(matches.every((match) => match.score > 0 && match.reasons.length > 0)).toBe(true);
	});

	it("ranks a show's DJs by its place, leaving out those too far away", async () => {
		const show = { genres: ['techno'], radiusKm: 50 };
		const [here] = await t.performers.match({ ...show, location: { lat: 52.52, lng: 13.405 } });

		expect(here).toMatchObject({ candidate: { dj: { profile: { did: DJ }, distanceKm: 0 } } });
		expect(here.reasons).toContain('Local');
		// Munich, about 500 km from Berlin.
		expect(await t.performers.match({ ...show, location: { lat: 48.137, lng: 11.575 } })).toEqual([]);
	});

	it('counts the listed DJs, and their cities', async () => {
		expect(await t.performers.stats()).toMatchObject({ total: 2, cityCount: 1 });
	});

	it("leaves out a DJ while their account isn't active, and shows them again once it is", async () => {
		const found = async () => {
			const [search, matches, stats] = await Promise.all([
				t.performers.search({ sort: 'name' }),
				t.performers.match({ genres: ['techno'], radiusKm: 50 }),
				t.performers.stats()
			]);

			return {
				search: search.items.map(who),
				match: matches.map((match) => who(match.candidate)).toSorted(),
				total: stats.total
			};
		};

		t.accountStatus.set(DJ, 'deactivated');
		await t.accountStatuses.refresh();
		expect(await found()).toEqual({ search: [], match: [], total: 1 });

		t.accountStatus.set(DJ, 'active');
		await t.accountStatuses.refresh();
		expect(await found()).toEqual({ search: [DJ], match: [DJ], total: 2 });
	});

	it("leaves out a DJ Bluesky's moderation service took down, and shows them again once it lifts the takedown", async () => {
		const found = async () => (await t.performers.search({ sort: 'name' })).items.map(who);

		// Their own PDS still calls them active.
		t.accountStatus.set(DJ, 'active');
		t.labels.push(takedownLabel(DJ));
		await t.accountStatuses.refresh();
		expect(await found()).toEqual([]);

		t.labels.push(liftedLabel(DJ));
		await t.accountStatuses.refresh();
		expect(await found()).toEqual([DJ]);
	});

	it("shows a DJ found deleted once their PDS says they're active, as after moving PDS", async () => {
		const found = async () => (await t.performers.search({ sort: 'name' })).items.map((item) => item.kind);

		t.accountStatus.set(DJ, 'deleted');
		await t.accountStatuses.refresh();
		t.accountStatus.set(DJ, 'active');
		await t.accountStatuses.refresh();

		expect(await found()).toEqual(['dj']);
	});
});
