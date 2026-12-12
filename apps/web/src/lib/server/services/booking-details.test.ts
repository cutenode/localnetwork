import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { COLLECTION, SPACE_TYPE } from '#lib/nsid.ts';
import type { BookingDetails } from '#lib/types.ts';
import { spaceUri } from '../atproto/spaces';
import { ForbiddenError } from '../core';
import { createTestServices, ROOT } from '../testing/core';
import { djServices, listedDj } from '../testing/performers';
import { ADMIN, CODJ, DJ, PROMOTER } from '../testing/press-kits';
import { DETAILS_KEY } from './booking-details';

/** A moderator, staff who aren't an admin. */
const MOD = 'did:plc:mod';

/** Someone in the DJ's space who holds everything but bookings.answer. */
const QUIET = 'did:plc:quiet';

const DETAILS = {
	bookingEmail: 'bookings@neon-tide.test',
	bookingPhone: '+49 30 1234567',
	fees: [{ tier: 'established', label: 'Club nights', currency: 'EUR', minAmount: 800, maxAmount: 1200 }]
};

describe("a DJ's booking details", () => {
	let f: Awaited<ReturnType<typeof djServices>>;

	beforeEach(async () => {
		f = await djServices({ admin: ADMIN, dj: DJ, manager: CODJ, capable: [ADMIN, DJ, CODJ, PROMOTER] });
		const admin = await f.t.viewer(ADMIN);
		await f.t.turnOn(QUIET, 'performer');
		await f.t.sharedSpaces.addPerson(admin, f.space, { did: QUIET, role: 'member' });
		await f.t.sharedSpaces.updatePerson(admin, f.space, QUIET, {
			capabilities: ['page.edit', 'presskits.manage', 'shows.manage']
		});
	});

	afterEach(async () => {
		await f.t.audit.idle();
		await f.t.db.destroy();
	});

	const read = async (did: string) => f.t.bookingDetails.read(await f.t.viewer(did), f.team);

	it('are kept for the people who answer its bookings, who read them back', async () => {
		await f.t.bookingDetails.save(await f.t.viewer(CODJ), f.team, DETAILS);

		expect(await read(DJ)).toMatchObject({ details: DETAILS, editable: true, receipts: [] });
		expect(await read(CODJ)).toMatchObject({ details: DETAILS, editable: true });
	});

	it('name the language of their notes, rider and hospitality, kept while those stay the same, and none once they have none', async () => {
		const stored = () => f.t.net.spaceRecordsIn(spaceUri(ROOT, SPACE_TYPE.bookingDetails, f.team.key!), ROOT)[0].value;

		const save = async (details: BookingDetails) =>
			f.t.bookingDetails.save(await f.t.viewer(DJ), f.team, { ...DETAILS, ...details });

		await save({ techRider: '2x CDJ-3000' });
		expect(stored().langs).toEqual(['en']);

		stored().langs = ['de'];
		await save({ techRider: '2x CDJ-3000', bookingPhone: '+49 30 7654321' });
		expect(stored().langs).toEqual(['de']);

		await save({ techRider: '3x CDJ-3000' });
		expect(stored().langs).toEqual(['en']);

		await save({});
		expect(stored().langs).toBeUndefined();
	});

	it('give nothing to anyone else, someone in it without bookings.answer included, and let none of them write', async () => {
		await f.t.bookingDetails.save(await f.t.viewer(DJ), f.team, DETAILS);

		expect(await read(QUIET)).toBeNull();
		expect(await read(PROMOTER)).toBeNull();
		await expect(f.t.bookingDetails.save(await f.t.viewer(QUIET), f.team, {})).rejects.toThrow(ForbiddenError);
		expect(await read(DJ)).toMatchObject({ details: DETAILS });
	});

	it('let staff read them, never change them, and log each read, which the performer sees as a receipt', async () => {
		await f.t.bookingDetails.save(await f.t.viewer(DJ), f.team, DETAILS);

		expect(await read(ADMIN)).toMatchObject({ details: DETAILS, editable: false });
		await expect(f.t.bookingDetails.save(await f.t.viewer(ADMIN), f.team, {})).rejects.toThrow(ForbiddenError);

		expect(await f.t.audit.list({ action: 'performer.detailsRead' })).toMatchObject([
			{ actorDid: ADMIN, subject: f.team.uri, summary: "Read Neon Tide's booking details" }
		]);
		expect((await read(DJ))?.receipts).toMatchObject([{ staff: { did: ADMIN } }]);
	});

	it('read as empty before anyone saves any, without starting their space', async () => {
		expect(await read(DJ)).toEqual({ details: {}, updatedAt: null, editable: true, receipts: [] });
	});

	it('read as empty once the record in their space is gone', async () => {
		await f.t.bookingDetails.save(await f.t.viewer(DJ), f.team, DETAILS);
		const root = await f.t.core.root();
		await root.deleteSpaceRecord({
			space: spaceUri(root.did, SPACE_TYPE.bookingDetails, f.team.key!),
			collection: COLLECTION.performerDetails,
			rkey: DETAILS_KEY
		});

		expect(await read(DJ)).toMatchObject({ details: {}, updatedAt: null });
	});

	it('log a moderator reading them as a moderator', async () => {
		await f.t.staff.grant(await f.t.viewer(ADMIN), MOD, 'moderator');

		expect(await read(MOD)).toMatchObject({ editable: false });
		expect(await f.t.audit.list({ action: 'performer.detailsRead' })).toMatchObject([
			{ actorDid: MOD, actorRole: 'moderator' }
		]);
	});
});

describe("a DJ's booking details before their space exists", () => {
	let t: Awaited<ReturnType<typeof createTestServices>>;

	beforeEach(async () => {
		t = await createTestServices({ admins: [ADMIN], capable: [DJ] });
		await listedDj(t, ADMIN, DJ, { name: 'Neon Tide' });
	});

	afterEach(async () => {
		await t.audit.idle();
		await t.db.destroy();
	});

	it('read as empty for the DJ, who has to set up their page before saving any', async () => {
		const team = await t.teams.forDj(DJ);
		const viewer = await t.viewer(DJ);

		expect(await t.bookingDetails.read(viewer, team)).toEqual({
			details: {},
			updatedAt: null,
			editable: true,
			receipts: []
		});
		await expect(t.bookingDetails.save(viewer, team, DETAILS)).rejects.toThrow('Set up your DJ page first');
	});
});
