import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { shortDid } from '#lib/format.ts';
import { HappyViewError } from '#lib/server/happyview/client.ts';
import { createTestServices } from '#lib/server/testing/core.ts';
import { listedDj } from '#lib/server/testing/performers.ts';
import { callRoute, loadRoute } from '#lib/testing/route-event.ts';
import { load } from './+page.server.ts';
import type { PageServerData } from './$types';

const ADMIN = 'did:plc:admin';

const DJ = 'did:plc:dj';

const PROMOTER = 'did:plc:promoter';

const STRANGER = 'did:plc:stranger';

/** Another DJ called Neon Tide, under another handle. */
const TWIN = 'did:plc:twin';

/** A DJ with a name of their own. */
const ORBIT = 'did:plc:orbit';

/** The services, with DJ listed in Find DJs as Neon Tide. */
async function services() {
	const t = await createTestServices({ admins: [ADMIN], capable: [ADMIN, DJ, PROMOTER, STRANGER, TWIN, ORBIT] });

	return { t, dj: await listedDj(t, ADMIN, DJ, { name: 'Neon Tide' }) };
}

let f: Awaited<ReturnType<typeof services>>;

beforeEach(async () => {
	f = await services();
	await f.t.turnOn(PROMOTER, 'promoter');
});

afterEach(async () => {
	await f.t.audit.idle();
	await f.t.db.destroy();
});

/** The bookings page as `did` opens it. */
const listed = async (did: string) =>
	loadRoute<PageServerData>(load, { app: f.t, viewer: await f.t.viewer(did), url: '/dashboard/bookings' });

it('lists the booking threads the viewer is in, on either side', async () => {
	await f.t.bookings.start({
		actor: await f.t.viewer(PROMOTER),
		performerUri: f.dj,
		show: { title: 'Warehouse Night' },
		message: 'Free on the 12th?'
	});

	const [asPromoter, asDj, asStranger] = await Promise.all([PROMOTER, DJ, STRANGER].map(listed));

	expect(asPromoter.threads.map((thread) => thread.title)).toEqual(['Warehouse Night']);
	expect(asDj.threads.map((thread) => thread.skey)).toEqual(asPromoter.threads.map((thread) => thread.skey));
	expect([...(await asDj.names)!.values()].map((performer) => performer.name)).toEqual(['Neon Tide']);
	expect(asDj.performerCount).toBe(1);
	expect(asStranger.threads).toEqual([]);
	expect(asStranger.performerCount).toBe(0);
});

it('tells DJs of the same name apart for the filter by their handle', async () => {
	const twin = await listedDj(f.t, ADMIN, TWIN, { name: 'neon tide', handle: 'twin.test' });
	const orbit = await listedDj(f.t, ADMIN, ORBIT, { name: 'Low Orbit', handle: 'orbit.test' });

	for (const performerUri of [f.dj, twin, orbit])
		await f.t.bookings.start({
			actor: await f.t.viewer(PROMOTER),
			performerUri,
			show: { title: 'Warehouse Night' },
			message: 'Free on the 12th?'
		});

	const names = new Map(
		[...(await (await listed(PROMOTER)).names)!.values()].map((performer) => [performer.uri, performer])
	);

	expect(names.get(twin)?.detail).toBe('@twin.test');
	expect(names.get(f.dj)?.detail).toBe(shortDid(DJ));
	expect(names.get(orbit)).not.toHaveProperty('detail');
});

it('shows the threads while the directory is down, and says it has no names for them', async () => {
	await f.t.bookings.start({
		actor: await f.t.viewer(PROMOTER),
		performerUri: f.dj,
		show: { title: 'Warehouse Night' },
		message: 'Free on the 12th?'
	});
	vi.spyOn(f.t.directory, 'query').mockRejectedValue(new HappyViewError(503, 'down'));

	const { threads, names } = await listed(DJ);

	expect(threads.map((thread) => thread.title)).toEqual(['Warehouse Night']);
	expect(await names).toBeNull();
});

it('shows the threads without names when reading the directory fails some other way', async () => {
	await f.t.bookings.start({
		actor: await f.t.viewer(PROMOTER),
		performerUri: f.dj,
		show: { title: 'Warehouse Night' },
		message: 'Free on the 12th?'
	});
	vi.spyOn(f.t.directory, 'query').mockRejectedValue(new Error('socket hang up'));

	const { threads, names } = await listed(DJ);

	expect(threads.map((thread) => thread.title)).toEqual(['Warehouse Night']);
	expect(await names).toBeNull();
});

it("doesn't hold the threads back for a slow directory", async () => {
	await f.t.bookings.start({
		actor: await f.t.viewer(PROMOTER),
		performerUri: f.dj,
		show: { title: 'Warehouse Night' },
		message: 'Free on the 12th?'
	});
	vi.spyOn(f.t.directory, 'query').mockReturnValue(new Promise(() => {}));

	const { threads, names } = await listed(DJ);

	expect(threads.map((thread) => thread.title)).toEqual(['Warehouse Night']);
	expect(names).toBeInstanceOf(Promise);
});

it('sends someone signed out to sign in', async () => {
	await expect(callRoute(load, { app: f.t, url: '/dashboard/bookings' })).rejects.toMatchObject({
		status: 303,
		location: '/login?next=%2Fdashboard%2Fbookings'
	});
});
