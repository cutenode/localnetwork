import { isRedirect } from '@sveltejs/kit';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { shortDid } from '#lib/format.ts';
import { createTestServices } from '#lib/server/testing/core.ts';
import { listedDj } from '#lib/server/testing/performers.ts';
import { callRoute, loadRoute } from '#lib/testing/route-event.ts';
import { actions, load } from './+page.server.ts';
import type { PageServerData } from './$types';

const ADMIN = 'did:plc:admin';

const DJ = 'did:plc:dj';

const PROMOTER = 'did:plc:promoter';

const STRANGER = 'did:plc:stranger';

/** A second DJ, saved to the promoter's planner but not on any show. */
const ORBIT = 'did:plc:orbit';

/** Another DJ called Low Orbit, under another handle. */
const TWIN = 'did:plc:twin';

/** An account whose PDS can't write to spaces. */
const NO_SPACES = 'did:plc:nospaces';

/** The services, and the listed DJ whose show the promoter plans. */
type Fixture = { t: Awaited<ReturnType<typeof createTestServices>>; dj: string };

let f: Fixture;

/** ORBIT's performer URI. */
let saved: string;

beforeEach(async () => {
	const t = await createTestServices({ admins: [ADMIN], capable: [ADMIN, DJ, ORBIT, TWIN, PROMOTER, STRANGER] });
	f = { t, dj: await listedDj(t, ADMIN, DJ, { name: 'Neon Tide' }) };
	await t.turnOn(PROMOTER, 'promoter');
	await t.turnOn(NO_SPACES, 'promoter');
	saved = await listedDj(t, ADMIN, ORBIT, { name: 'Low Orbit' });
	await f.t.planner.save(await f.t.viewer(PROMOTER), saved);
});

afterEach(async () => {
	await f.t.audit.idle();
	await f.t.db.destroy();
});

/** The show editor for `rkey`, opened by `did`. */
const opened = async (rkey: string, did = PROMOTER) =>
	loadRoute<PageServerData>(load, {
		app: f.t,
		viewer: await f.t.viewer(did),
		url: `/dashboard/planner/shows/${rkey}`,
		params: { rkey }
	});

/** Posts the show editor for `rkey` as the promoter. */
const submit = async (rkey: string, form: Record<string, string | string[]>) =>
	callRoute(actions.default, {
		app: f.t,
		viewer: await f.t.viewer(PROMOTER),
		url: `/dashboard/planner/shows/${rkey}`,
		params: { rkey },
		form
	});

/** Where `running` redirects to, as SvelteKit throws it, or null when it doesn't redirect. */
async function redirectOf(running: Promise<unknown>) {
	try {
		await running;
	} catch (thrown) {
		if (isRedirect(thrown)) return thrown;
		throw thrown;
	}

	return null;
}

it('opens a new show with the saved performers to pick from', async () => {
	const data = await opened('new');

	expect(data).toMatchObject({ show: null, isNew: true, saves: [{ performer: saved }] });
	expect(Object.keys(data.performers)).toEqual([saved]);
});

it('tells saved DJs of the same name apart by their handle', async () => {
	const twin = await listedDj(f.t, ADMIN, TWIN, { name: 'low orbit', handle: 'twin.test' });
	await f.t.planner.save(await f.t.viewer(PROMOTER), twin);
	await f.t.planner.save(await f.t.viewer(PROMOTER), f.dj);
	const { performers } = await opened('new');

	expect(performers[twin].detail).toBe('@twin.test');
	expect(performers[saved].detail).toBe(shortDid(ORBIT));
	expect(performers[f.dj]).not.toHaveProperty('detail');
});

it("opens a planned show with its lineup's performers as well as the saved ones", async () => {
	const rkey = await f.t.planner.saveShow(await f.t.viewer(PROMOTER), {
		details: { title: 'Rooftop Rave' },
		lineup: [{ performer: f.dj, status: 'contacted' }]
	});

	const data = await opened(rkey);

	expect(data).toMatchObject({ isNew: false, show: { rkey, details: { title: 'Rooftop Rave' } }, bookings: {} });
	expect(Object.keys(data.performers).sort()).toEqual([saved, f.dj].sort());
});

it('names the booking each lineup performer was asked through from this show', async () => {
	const promoter = await f.t.viewer(PROMOTER);
	const lineup = [{ performer: f.dj, status: 'contacted' as const }];
	const rkey = await f.t.planner.saveShow(promoter, { details: { title: 'Rooftop Rave' }, lineup });
	const other = await f.t.planner.saveShow(promoter, { details: { title: 'Afterparty' }, lineup });

	const space = await f.t.bookings.start({
		actor: promoter,
		performerUri: f.dj,
		show: { title: 'Rooftop Rave' },
		message: 'Free?',
		plannerShow: rkey
	});

	expect((await opened(rkey)).bookings).toEqual({ [f.dj]: space.split('/').at(-1) });
	expect((await opened(other)).bookings).toEqual({});
	expect((await opened('new')).bookings).toEqual({});
});

it("says a show that isn't planned isn't found, and why an account without spaces has no planner", async () => {
	await expect(opened('3lmissing')).rejects.toMatchObject({ status: 404, body: { message: 'Show not found' } });
	await expect(opened('new', NO_SPACES)).rejects.toMatchObject({
		status: 400,
		body: { message: "Your PDS doesn't support atproto spaces yet, so the private planner isn't available" }
	});
});

it("sends someone who doesn't promote to the planner page, which says how to turn it on", async () => {
	expect(await redirectOf(opened('new', STRANGER))).toMatchObject({ status: 303, location: '/dashboard/planner' });
});

it('lets an unexpected failure through as it is', async () => {
	const broken = { ...f.t, profiles: { many: () => Promise.reject(new Error('directory down')) } };

	await expect(
		loadRoute<PageServerData>(load, {
			app: broken,
			viewer: await f.t.viewer(PROMOTER),
			url: '/',
			params: { rkey: 'new' }
		})
	).rejects.toThrow('directory down');
});

it('sends someone signed out to sign in', async () => {
	await expect(
		loadRoute<PageServerData>(load, { app: f.t, url: '/dashboard/planner/shows/new', params: { rkey: 'new' } })
	).rejects.toMatchObject({ status: 303, location: '/login?next=%2Fdashboard%2Fplanner%2Fshows%2Fnew' });
});

it('plans a new show with its lineup, and opens it', async () => {
	const redirect = await redirectOf(
		submit('new', {
			title: 'Rooftop Rave',
			date: '2026-12-31',
			slotPerformer: [f.dj, saved, 'at://did:plc:other/xyz.localnetwork.thing/3lother'],
			slotStatus: ['confirmed', 'maybe'],
			slotLabel: ['  Headliner  ', ' ']
		})
	);

	const [show] = await f.t.planner.shows(await f.t.viewer(PROMOTER));

	expect(redirect).toMatchObject({ status: 303, location: `/dashboard/planner/shows/${show.rkey}` });
	expect(show.details.title).toBe('Rooftop Rave');
	expect(show.lineup).toEqual([
		{ performer: f.dj, status: 'confirmed', slot: 'Headliner' },
		{ performer: saved, status: 'considering' },
		{ performer: 'at://did:plc:other/xyz.localnetwork.thing/3lother', status: 'considering' }
	]);
});

it('updates a planned show in place, cutting a long slot label', async () => {
	const promoter = await f.t.viewer(PROMOTER);
	const rkey = await f.t.planner.saveShow(promoter, { details: { title: 'Draft' }, lineup: [] });

	await expect(
		submit(rkey, {
			title: 'Rooftop Rave',
			slotPerformer: f.dj,
			slotStatus: 'contacted',
			slotLabel: 'x'.repeat(80)
		})
	).rejects.toMatchObject({ status: 303, location: `/dashboard/planner/shows/${rkey}` });
	expect(await f.t.planner.shows(promoter)).toMatchObject([
		{
			rkey,
			details: { title: 'Rooftop Rave' },
			lineup: [{ performer: f.dj, status: 'contacted', slot: 'x'.repeat(64) }]
		}
	]);
});

it('keeps what was typed, lineup included, when the show is refused', async () => {
	const result = await submit('new', { title: '', venue: 'The Lot', slotPerformer: f.dj });

	expect(result).toMatchObject({
		status: 400,
		data: {
			error: 'Give the show a name',
			values: { venue: 'The Lot', lineup: [{ performer: f.dj, status: 'considering' }] }
		}
	});
	expect(await f.t.planner.shows(await f.t.viewer(PROMOTER))).toEqual([]);
});
