import { afterEach, beforeEach, expect, it } from 'vitest';
import { shortDid } from '#lib/format.ts';
import { createTestServices } from '#lib/server/testing/core.ts';
import { listedDj } from '#lib/server/testing/performers.ts';
import { callRoute, loadRoute } from '#lib/testing/route-event.ts';
import type { PageServerData } from './$types';
import { actions, load } from './+page.server.ts';

const ADMIN = 'did:plc:admin';

const DJ = 'did:plc:dj';

const PROMOTER = 'did:plc:promoter';

/** Someone who doesn't promote. */
const STRANGER = 'did:plc:stranger';

/** Another DJ called Neon Tide, under another handle. */
const TWIN = 'did:plc:twin';

/** A DJ with a name of their own. */
const ORBIT = 'did:plc:orbit';

/** An account whose PDS can't write to spaces. */
const NO_SPACES = 'did:plc:nospaces';

/** The services, with DJ listed in Find DJs as Neon Tide. */
async function services() {
	const t = await createTestServices({ admins: [ADMIN], capable: [ADMIN, DJ, PROMOTER, STRANGER, TWIN, ORBIT] });

	return { t, dj: await listedDj(t, ADMIN, DJ, { name: 'Neon Tide' }) };
}

let f: Awaited<ReturnType<typeof services>>;

beforeEach(async () => {
	f = await services();
	await f.t.turnOn(PROMOTER, 'promoter');
	await f.t.turnOn(NO_SPACES, 'promoter');
});

afterEach(async () => {
	await f.t.audit.idle();
	await f.t.db.destroy();
});

/** The promoter's planner with Neon Tide saved and one show planned around it. Returns the show's key. */
async function planned() {
	const promoter = await f.t.viewer(PROMOTER);
	await f.t.planner.save(promoter, f.dj, 'Ask about NYE');

	return f.t.planner.saveShow(promoter, {
		details: { title: 'Rooftop Rave', date: '2026-12-31T22:00:00.000Z' },
		lineup: [{ performer: f.dj, status: 'considering' }]
	});
}

it('loads the saved performers and planned shows, with the performers they name', async () => {
	const rkey = await planned();

	const data = await callRoute(load, { app: f.t, viewer: await f.t.viewer(PROMOTER), url: '/dashboard/planner' });

	expect(data).toMatchObject({
		available: true,
		saves: [{ performer: f.dj, note: 'Ask about NYE' }],
		shows: [{ rkey, details: { title: 'Rooftop Rave' } }],
		performers: {
			[f.dj]: { href: `/@${DJ}`, inquiry: `performer=${encodeURIComponent(f.dj)}` }
		}
	});
});

it("shows someone who doesn't promote how to turn it on instead of a planner", async () => {
	const data = await callRoute(load, { app: f.t, viewer: await f.t.viewer(STRANGER), url: '/dashboard/planner' });

	expect(data).toMatchObject({ available: false, promotersOnly: true, saves: [], shows: [] });
});

it("tells a show's DJs of the same name apart by their handle", async () => {
	const twin = await listedDj(f.t, ADMIN, TWIN, { name: 'neon tide', handle: 'twin.test' });
	const other = await listedDj(f.t, ADMIN, ORBIT, { name: 'Low Orbit', handle: 'orbit.test' });

	await f.t.planner.saveShow(await f.t.viewer(PROMOTER), {
		details: { title: 'Rooftop Rave' },
		lineup: [f.dj, twin, other].map((performer) => ({ performer, status: 'considering' as const }))
	});

	const { performers } = await loadRoute<PageServerData>(load, {
		app: f.t,
		viewer: await f.t.viewer(PROMOTER),
		url: '/dashboard/planner'
	});

	expect(performers[twin].detail).toBe('@twin.test');
	expect(performers[f.dj].detail).toBe(shortDid(DJ));
	expect(performers[other]).not.toHaveProperty('detail');
});

it('sends someone signed out to sign in', async () => {
	await expect(callRoute(load, { app: f.t, url: '/dashboard/planner' })).rejects.toMatchObject({
		status: 303,
		location: '/login?next=%2Fdashboard%2Fplanner'
	});
});

it('takes a performer off the planner', async () => {
	await planned();
	const promoter = await f.t.viewer(PROMOTER);

	const result = await callRoute(actions.unsave, {
		app: f.t,
		viewer: promoter,
		url: '/dashboard/planner?/unsave',
		form: { performer: f.dj }
	});

	expect(result).toEqual({ success: 'Removed' });
	expect(await f.t.planner.saves(promoter)).toEqual([]);
});

it('deletes a planned show', async () => {
	const rkey = await planned();
	const promoter = await f.t.viewer(PROMOTER);

	const result = await callRoute(actions.deleteShow, {
		app: f.t,
		viewer: promoter,
		url: '/dashboard/planner?/deleteShow',
		form: { rkey }
	});

	expect(result).toEqual({ success: 'Show deleted' });
	expect(await f.t.planner.shows(promoter)).toEqual([]);
});

it("says why the planner can't change for an account whose server has no spaces", async () => {
	const viewer = await f.t.viewer(NO_SPACES);
	const unsaved = await callRoute(actions.unsave, { app: f.t, viewer, url: '/', form: { performer: f.dj } });
	const deleted = await callRoute(actions.deleteShow, { app: f.t, viewer, url: '/', form: { rkey: '3lplanned' } });

	const error = "Your PDS doesn't support atproto spaces yet, so the private planner isn't available";

	expect(unsaved).toMatchObject({ status: 400, data: { error } });
	expect(deleted).toMatchObject({ status: 400, data: { error } });
});
