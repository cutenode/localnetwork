import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BSKY_PROFILE, COLLECTION } from '#lib/nsid.ts';
import { HappyViewClient } from '#lib/server/happyview/client.ts';
import { IndexedRepo } from '#lib/server/happyview/indexed.ts';
import { silentLogger } from '#lib/server/logger.ts';
import { BookingPerformers } from '#lib/server/services/booking-performers.ts';
import { BookingService } from '#lib/server/services/bookings.ts';
import { DjService } from '#lib/server/services/dj.ts';
import { DjListings } from '#lib/server/services/dj-listings.ts';
import { FollowService } from '#lib/server/services/follows.ts';
import { PerformerService } from '#lib/server/services/performer-registry.ts';
import { ProfileService } from '#lib/server/services/profiles.ts';
import { ShowService } from '#lib/server/services/shows.ts';
import { DJ, NO_SPACES, pressKitServices, PROMOTER } from '#lib/server/testing/press-kits.ts';
import { callRoute, loadRoute } from '#lib/testing/route-event.ts';
import type { Viewer } from '#lib/types.ts';
import { load as layout } from './+layout.server.ts';
import { load } from './+page.server.ts';
import type { LayoutServerData, PageServerData } from './$types';

let f: Awaited<ReturnType<typeof pressKitServices>>;

beforeEach(async () => {
	f = await pressKitServices();
});

afterEach(async () => {
	await f.t.audit.idle();
	await f.t.db.destroy();
});

/**
 * The overview as `did` opens it, under the dashboard layout's data, on `app` (the test services unless given), with
 * DJs' own records.
 */
async function overview(did: string, { app: given = f.t, as = {} }: { app?: object; as?: Partial<Viewer> } = {}) {
	const app = { dj: new DjService(f.t.indexedRepo, silentLogger), ...given };
	const viewer = { ...(await f.t.viewer(did)), ...as };
	const parent = await loadRoute<LayoutServerData>(layout, { app, viewer, url: '/dashboard' });

	return { ...parent, ...(await loadRoute<PageServerData>(load, { app, viewer, url: '/dashboard', parent })) };
}

/** The promoter asks Neon Tide about `title`. Returns the thread's space. */
const inquire = async (title: string) => {
	await f.t.turnOn(PROMOTER, 'promoter');

	return f.t.bookings.start({
		actor: await f.t.viewer(PROMOTER),
		performerUri: f.team.uri,
		show: { title },
		message: 'Free?'
	});
};

/** Saves `did`'s profile with only a performer section, over the one they have. */
const performerProfile = async (did: string) =>
	f.t.profiles.save(await f.t.viewer(did), {
		basics: { name: 'Neon' },
		performer: {},
		takesInquiries: true,
		avatar: 'keep',
		swap: (await f.t.profiles.get(did))?.cid ?? null
	});

/** Someone `did` can follow: the promoter's profile. */
const promoterProfile = async () => {
	await f.t.profiles.save(await f.t.viewer(PROMOTER), {
		basics: { name: 'Rooftop' },
		promoter: {},
		avatar: 'keep',
		swap: (await f.t.profiles.get(PROMOTER))?.cid ?? null
	});

	return (await f.t.profiles.get(PROMOTER))!;
};

it('counts what waits on the viewer, and says what is with others', async () => {
	await performerProfile(DJ);
	const answered = await inquire('Answered Night');
	await inquire('Waiting Night');
	await f.t.bookings.message({ actor: await f.t.viewer(DJ), space: answered, text: 'Yes, we can do it' });

	const data = await overview(DJ);

	expect((await data.needs).map((row) => row.title)).toEqual(['Reply to Waiting Night']);
	expect(await data.summary).toEqual({
		others: '1 booking is waiting on a promoter. Nothing needed from you.',
		hasBookings: true
	});
	expect(await data.firstRun).toBeNull();
});

it("says which requests are with staff, and which nights are next from the account's planner", async () => {
	const promoter = await f.t.viewer(PROMOTER);
	await f.t.turnOn(PROMOTER, 'promoter');
	const venue = await f.t.venues.add(promoter, { name: 'Tresor', address: { country: 'DE' } });
	await f.t.requests.submit({
		actor: await f.t.viewer(DJ),
		kind: 'claim',
		space: venue.space,
		claim: { relationship: 'owner', evidence: 'Our site' }
	});
	await f.t.requests.submit({
		actor: promoter,
		kind: 'claim',
		space: (await f.t.venues.add(await f.t.viewer(DJ), { name: 'Berghain', address: { country: 'DE' } })).space,
		claim: { relationship: 'owner', evidence: 'Our site' }
	});
	await f.t.planner.saveShow(promoter, {
		details: { title: 'Winter Social', date: '2099-12-12T22:00:00.000Z' },
		lineup: []
	});

	const data = await overview(PROMOTER);

	expect(await data.summary).toEqual({
		others: '1 request is with staff. Nothing needed from you.',
		hasBookings: false
	});
	expect((await data.nights).nights.map((night) => night.title)).toEqual(['Winter Social']);
});

it("shows a DJ's own announced nights, and stops once their profile says they don't perform", async () => {
	const year = new Date().getUTCFullYear() + 1;
	await performerProfile(DJ);
	await f.t.shows.save(await f.t.viewer(DJ), f.team.uri, {
		name: 'Tidal Hours',
		date: `${year}-11-07`,
		start: '23:00',
		venue: 'Halle Nord',
		location: { city: 'Berlin', country: 'DE', latE6: 52_520_000, lngE6: 13_405_000 },
		cancelled: false
	});

	expect((await (await overview(DJ)).nights).nights.map((night) => night.title)).toEqual(['Tidal Hours']);

	await f.t.profiles.save(await f.t.viewer(DJ), {
		basics: { name: 'Neon' },
		promoter: {},
		avatar: 'keep',
		swap: (await f.t.profiles.get(DJ))!.cid
	});

	expect((await (await overview(DJ)).nights).nights).toEqual([]);
});

it('offers someone without a profile one filled in from Bluesky', async () => {
	const promoter = f.t.net.client(PROMOTER);
	const avatar = await promoter.uploadBlob(new TextEncoder().encode('avatar'), 'image/png');
	await promoter.putRecord({
		collection: BSKY_PROFILE,
		rkey: 'self',
		record: { $type: BSKY_PROFILE, displayName: 'Rooftop Collective', avatar }
	});

	expect(await (await overview(PROMOTER)).firstRun).toEqual({ name: 'Rooftop Collective', hasAvatar: true });
});

it('names a first profile after the handle, or leaves it blank, without a Bluesky profile to read', async () => {
	expect(await (await overview(NO_SPACES, { as: { handle: 'nospaces.test' } })).firstRun).toEqual({
		name: 'nospaces.test',
		hasAvatar: false
	});

	const data = await overview(NO_SPACES);

	expect(await data.firstRun).toEqual({ name: '', hasAvatar: false });
	expect((await data.nights).nights).toEqual([]);
});

it("asks nobody to set up a profile while the directory can't say what they have, and says nights are missing", async () => {
	const down = new HappyViewClient({
		url: 'http://happyview.test',
		fetch: async () => new Response(null, { status: 503 })
	});

	const indexed = new IndexedRepo(down, silentLogger, 0);

	const app = {
		...f.t,
		profiles: new ProfileService(f.t.core, indexed, f.t.sets),
		shows: new ShowService(f.t.core, f.t.performerRegistry, down, indexed, 0)
	};

	const data = await overview(PROMOTER, { app });

	expect(await data.firstRun).toBeNull();
	expect(await data.onboarding).toBeNull();
	expect((await data.nights).failed).toBe(true);
});

it('gives a new account a checklist with nothing done, starting from Bluesky', async () => {
	expect(await (await overview(NO_SPACES, { as: { handle: 'nospaces.test' } })).onboarding).toEqual({
		profile: null,
		prefill: { name: 'nospaces.test', hasAvatar: false },
		listing: false,
		follows: false
	});
});

it('checks a DJ off once they are listed and follow someone', async () => {
	await performerProfile(DJ);
	const dj = await f.t.viewer(DJ);
	await f.t.follows.follow(dj, await promoterProfile());

	expect(await (await overview(DJ)).onboarding).toEqual({
		profile: expect.objectContaining({ basics: { name: 'Neon' }, performer: {} }),
		prefill: null,
		listing: true,
		follows: true
	});
});

it("leaves a step to do when what it checks can't be read", async () => {
	await performerProfile(DJ);
	const dj = await f.t.viewer(DJ);
	await f.t.follows.follow(dj, await promoterProfile());

	const down = new HappyViewClient({
		url: 'http://happyview.test',
		fetch: async () => new Response(null, { status: 503 })
	});

	const app = {
		...f.t,
		follows: new FollowService(f.t.core, down),
		djListings: new DjListings(f.t.core, new IndexedRepo(down, silentLogger, 0))
	};

	expect(await (await overview(DJ, { app })).onboarding).toMatchObject({ listing: false, follows: false });
});

it('streams what a slow directory holds up, and keeps booking threads while it is down', async () => {
	await inquire('Warehouse Night');

	let answer = (_response: Response) => {};

	const slow = new HappyViewClient({
		url: 'http://happyview.test',
		fetch: () => new Promise((resolve) => (answer = resolve))
	});

	const profiles = new ProfileService(f.t.core, new IndexedRepo(slow, silentLogger, 0), f.t.sets);
	const performerRegistry = new PerformerService(f.t.core, f.t.sharedSpaces, profiles, f.t.djListings);

	const app = {
		...f.t,
		bookings: new BookingService(
			f.t.core,
			new BookingPerformers(f.t.core, performerRegistry, profiles, f.t.djListings),
			profiles
		),
		performerRegistry,
		profiles
	};

	const data = await overview(DJ, { app });

	expect(data.needs).toBeInstanceOf(Promise);
	expect(data.nights).toBeInstanceOf(Promise);

	answer(new Response(null, { status: 503 }));
});

it('waits longer for the next nights than for the rest, so "Next up" comes with the page, and streams them after that', async () => {
	const promoter = await f.t.viewer(PROMOTER);
	await f.t.turnOn(PROMOTER, 'promoter');
	await f.t.planner.saveShow(promoter, {
		details: { title: 'Winter Social', date: '2099-12-12T22:00:00.000Z' },
		lineup: []
	});

	// The planner answers when let through; locallibrary's stats never do.
	const planned = Promise.withResolvers<void>();

	const app = {
		...f.t,
		dj: { fresh: () => undefined, activity: () => new Promise<never>(() => {}) },
		planner: {
			saves: (actor: Viewer) => f.t.planner.saves(actor),
			shows: async (actor: Viewer) => {
				await planned.promise;

				return f.t.planner.shows(actor);
			}
		}
	};

	const parent = await loadRoute<LayoutServerData>(layout, { app, viewer: promoter, url: '/dashboard' });
	const page = () => loadRoute<PageServerData>(load, { app, viewer: promoter, url: '/dashboard', parent });

	vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

	try {
		// Past the 150 ms the rest get, then the planner answers.
		const loading = page();
		await vi.advanceTimersByTimeAsync(300);
		planned.resolve();
		const data = await loading;

		expect(data.locallibrary).toBeInstanceOf(Promise);
		expect(data.nights).not.toBeInstanceOf(Promise);
		expect((await data.nights).nights.map((night) => night.title)).toEqual(['Winter Social']);

		// Past the nights' 500 ms too, they stream like the rest.
		const late = Promise.withResolvers<void>();
		app.planner.shows = async (actor) => {
			await late.promise;

			return f.t.planner.shows(actor);
		};

		const slower = page();
		await vi.advanceTimersByTimeAsync(600);
		const streamed = await slower;

		expect(streamed.nights).toBeInstanceOf(Promise);
		late.resolve();
		expect((await streamed.nights).nights.map((night) => night.title)).toEqual(['Winter Social']);
	} finally {
		vi.useRealTimers();
	}
});

/** Publishes `did`'s library stats, as locallibrary would. */
const publishStats = (did: string, generatedAt: string) =>
	f.t.net.client(did).putRecord({
		collection: COLLECTION.djProfile,
		rkey: 'self',
		record: { $type: COLLECTION.djProfile, generatedAt, precision: 'rounded', basis: 'plays' }
	});

/** Publishes a set `did` played on `date`, as locallibrary would. */
const publishSet = (did: string, rkey: string, set: { title: string; date: string; createdAt: string }) =>
	f.t.net.client(did).putRecord({
		collection: COLLECTION.djSet,
		rkey,
		record: { $type: COLLECTION.djSet, tracks: [], ...set }
	});

it('says when nothing is published from locallibrary', async () => {
	expect(await (await overview(DJ)).locallibrary).toEqual({ statsAt: null, sets: null });
});

it('says when stats alone are published', async () => {
	await publishStats(DJ, '2026-11-02T10:00:00.000Z');

	expect(await (await overview(DJ)).locallibrary).toEqual({ statsAt: '2026-11-02T10:00:00.000Z', sets: null });
});

it('links the newest set played, and says when a set was last published', async () => {
	await publishStats(DJ, '2026-11-02T10:00:00.000Z');
	await publishSet(DJ, '3kset000000a1', {
		title: 'Tidal Hours',
		date: '2026-11-07',
		createdAt: '2026-11-08T09:00:00.000Z'
	});
	// Played earlier, published later.
	await publishSet(DJ, '3kset000000a2', {
		title: 'Late show',
		date: '2026-10-20',
		createdAt: '2026-11-09T12:00:00.000Z'
	});

	expect(await (await overview(DJ, { as: { handle: 'neon.test' } })).locallibrary).toEqual({
		statsAt: '2026-11-02T10:00:00.000Z',
		sets: { href: '/@neon.test/sets/3kset000000a1', name: 'Tidal Hours', at: '2026-11-09T12:00:00.000Z' }
	});
});

it('sends someone signed out to sign in', async () => {
	await expect(callRoute(load, { app: f.t, url: '/dashboard' })).rejects.toMatchObject({
		status: 303,
		location: '/login?next=%2Fdashboard'
	});
});
