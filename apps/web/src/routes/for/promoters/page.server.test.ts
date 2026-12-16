import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { HappyViewClient } from '#lib/server/happyview/client.ts';
import { PerformerSearch } from '#lib/server/services/performers.ts';
import { givePoint, listedDj } from '#lib/server/testing/performers.ts';
import { ADMIN, FRIEND, pressKitServices, PROMOTER, STRANGER } from '#lib/server/testing/press-kits.ts';
import { loadRoute } from '#lib/testing/route-event.ts';
import type { PageServerData } from './$types';
import { load } from './+page.server.ts';
import { ADDRESS } from '#lib/places.ts';
import type { Address } from '#lib/types.ts';

let f: Awaited<ReturnType<typeof pressKitServices>>;

/** What the loads streamed, which every test waits for before the database goes. */
const streams: Promise<unknown>[] = [];

/** The page's data, its streams kept to wait for. */
const loaded = async (init: Parameters<typeof loadRoute>[1]) => {
	const data = await loadRoute<PageServerData>(load, init);
	streams.push(data.directory, data.shortlist, data.promoting);

	return data;
};

beforeEach(async () => {
	f = await pressKitServices();
});

afterEach(async () => {
	// What the page streams reads the database, so it finishes before the database goes.
	await Promise.allSettled(streams.splice(0));
	await f.t.audit.idle();
	await f.t.db.destroy();
});

const app = (performers: PerformerSearch = f.t.performers) => ({
	...f.t,
	performers,
	geocoder: { enabled: true },
	config: { publicUrl: 'https://localnetwork.test' }
});

const opened = async (did?: string, performers?: PerformerSearch) =>
	loaded({
		app: app(performers),
		viewer: did ? await f.t.viewer(did) : null,
		url: '/for/promoters'
	});

it("describes the page for search engines and link previews at the site's own address", async () => {
	expect(await opened()).toMatchObject({
		geocoder: true,
		meta: {
			title: 'For promoters',
			description:
				'Find DJs by sound, distance and budget, get a shortlist for your night, and book them in private threads.',
			url: 'https://localnetwork.test/for/promoters'
		}
	});
});

it("shows a real listing, then the matcher's shortlist for its sound near its city's point", async () => {
	const leeds = { $type: ADDRESS, locality: 'Leeds', country: 'GB' } satisfies Address;

	await givePoint(f.t, leeds, { latE6: 53_800_000, lngE6: -1_550_000 });
	await listedDj(f.t, ADMIN, FRIEND, {
		name: 'Filled In',
		location: leeds,
		performer: { tagline: 'Late-night jungle', genres: ['jungle'], fees: [{ tier: 'established' }] }
	});

	const data = await opened();

	expect(await data.directory).toMatchObject({
		example: { dj: { profile: { record: { basics: { name: 'Filled In' } } } } },
		djs: 2,
		cities: 2
	});
	expect(await data.shortlist).toMatchObject({
		genre: 'jungle',
		place: 'Leeds, GB',
		href: '/match?go=1&genres=jungle&radius=50&place=Leeds%2C+GB&lat=53.8&lng=-1.55',
		results: [
			{
				candidate: { dj: { profile: { record: { basics: { name: 'Filled In' } } } } },
				reasons: expect.arrayContaining(['Plays jungle'])
			}
		]
	});
});

it('searches by sound alone for a listing whose city has no point', async () => {
	const bare = await listedDj(f.t, ADMIN, FRIEND, {
		name: 'Halflight',
		location: { $type: ADDRESS, locality: 'Leeds', country: 'GB' },
		performer: { tagline: 'Garage', genres: ['garage'], fees: [{ tier: 'emerging' }] }
	});

	const shortlist = await (await opened()).shortlist;

	expect(shortlist).toMatchObject({ genre: 'garage', place: null, href: '/match?go=1&genres=garage&radius=50' });
	expect(shortlist?.results.map((result) => result.candidate.dj.profile.uri)).toEqual([bare]);
});

it('has an empty shortlist while nobody is listed', async () => {
	vi.spyOn(f.t.performers, 'search').mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 12 });

	const data = await opened();

	expect(await data.directory).toMatchObject({ example: null });
	expect(await data.shortlist).toEqual({ genre: null, place: null, href: '/match', results: [] });
});

it('still opens while HappyView is down', async () => {
	const offline = new HappyViewClient({
		url: 'http://happyview.test',
		fetch: async () => new Response('Service Unavailable', { status: 503 })
	});

	const data = await opened(PROMOTER, new PerformerSearch(f.t.core, offline, f.t.profiles));

	expect(await data.directory).toBeNull();
	expect(await data.shortlist).toBeNull();
});

it('knows whether someone signed in has the promoter section on', async () => {
	await f.t.profiles.save(await f.t.viewer(PROMOTER), {
		basics: { name: 'Pat' },
		promoter: {},
		avatar: 'keep',
		swap: null
	});

	expect(await (await opened()).promoting).toBe(false);
	expect(await (await opened(PROMOTER)).promoting).toBe(true);
	expect(await (await opened(STRANGER)).promoting).toBe(false);
});
