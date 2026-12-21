import { afterEach, beforeEach, expect, it } from 'vitest';
import { ADMIN, pressKitServices, PROMOTER } from '#lib/server/testing/press-kits.ts';
import { loadRoute } from '#lib/testing/route-event.ts';
import { load as layout } from '../+layout.server.ts';
import type { LayoutServerData } from '../$types';
import { load } from './+page.server.ts';
import type { PageServerData } from './$types';

let f: Awaited<ReturnType<typeof pressKitServices>>;

beforeEach(async () => {
	f = await pressKitServices();
	await f.t.turnOn(PROMOTER, 'promoter');
});

afterEach(async () => {
	await f.t.audit.idle();
	await f.t.db.destroy();
});

const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();

it('lists every night for a year ahead, not just the first few', async () => {
	const promoter = await f.t.viewer(PROMOTER);

	for (const days of [3, 10, 20, 40, 80, 160, 300, 400]) {
		await f.t.planner.saveShow(promoter, { details: { title: `In ${days} days`, date: inDays(days) }, lineup: [] });
	}

	const parent = await loadRoute<LayoutServerData>(layout, { app: f.t, viewer: promoter, url: '/dashboard' });

	const data = await loadRoute<PageServerData>(load, {
		app: f.t,
		viewer: promoter,
		url: '/dashboard/calendar',
		parent,
		flags: { dashboardCalendar: true }
	});

	const { nights, more, failed } = await data.nights;

	expect(nights.map((night) => night.title)).toEqual([3, 10, 20, 40, 80, 160, 300].map((days) => `In ${days} days`));
	expect(more).toBe(0);
	expect(failed).toBe(false);
});

it("lists the events they're going to beside their own nights", async () => {
	const promoter = await f.t.viewer(PROMOTER);
	const admin = await f.t.viewer(ADMIN);
	const day = inDays(10).slice(0, 10);
	const party = await f.t.parties.start(admin, { basics: { name: 'Night Shift' }, avatar: 'keep', publish: true });

	const venue = await f.t.venues.add(admin, {
		name: 'Tresor',
		address: { country: 'DE', locality: 'Berlin' },
		geo: { latitude: '52.51', longitude: '13.42' }
	});

	const uri = await f.t.events.create(admin, party, {
		name: 'Winter Opening',
		date: day,
		start: '23:00',
		venue: venue.space,
		audience: 'public',
		publish: true
	});

	await f.t.rsvps.answer(promoter, (await f.t.events.get(uri))!, 'going');
	await f.t.planner.saveShow(promoter, { details: { title: 'Own Night', date: `${day}T21:00:00.000Z` }, lineup: [] });

	const parent = await loadRoute<LayoutServerData>(layout, { app: f.t, viewer: promoter, url: '/dashboard' });

	const data = await loadRoute<PageServerData>(load, {
		app: f.t,
		viewer: promoter,
		url: '/dashboard/calendar',
		parent,
		flags: { dashboardCalendar: true }
	});

	const { nights, failed } = await data.nights;

	expect(nights.map(({ date, title, detail }) => [date, title, detail])).toEqual([
		[day, 'Own Night', 'Planned'],
		[day, 'Winter Opening', 'Going · Tresor']
	]);
	expect(failed).toBe(false);
});

it("isn't there while dashboardCalendar is off for the viewer", async () => {
	const promoter = await f.t.viewer(PROMOTER);
	const parent = await loadRoute<LayoutServerData>(layout, { app: f.t, viewer: promoter, url: '/dashboard' });

	await expect(
		loadRoute(load, { app: f.t, viewer: promoter, url: '/dashboard/calendar', parent })
	).rejects.toMatchObject({
		status: 404
	});
});
