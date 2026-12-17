import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { HappyViewClient } from '#lib/server/happyview/client.ts';
import { silentLogger } from '#lib/server/logger.ts';
import { PerformerSearch } from '#lib/server/services/performers.ts';
import type { ProfileService } from '#lib/server/services/profiles.ts';
import { ShowService, type Venue } from '#lib/server/services/shows.ts';
import { createTestServices } from '#lib/server/testing/core.ts';
import { BERLIN, BERLIN_POINT, givePoint, listedDj } from '#lib/server/testing/performers.ts';
import { loadRoute, routeEvent } from '#lib/testing/route-event.ts';
import type { Address, PerformerSection, StrongRef } from '#lib/types.ts';
import type { PageServerData } from './$types';
import { load } from './+page.server.ts';
import { ADDRESS } from '#lib/places.ts';

const ADMIN = 'did:plc:admin';

/** Neon Tide, a listed DJ in Berlin. */
const DJ = 'did:plc:dj';

/** Harbour Lights, a listed DJ in Hamburg. */
const HARBOUR = 'did:plc:harbour';

/** Saffron Social, another listed DJ. */
const SAFFRON = 'did:plc:saffron';

/** Dock Lights, a listed DJ in Hamburg with a mix. */
const DOCKS = 'did:plc:docks';

/** Sixteen more DJs, each in a city and a genre of their own. */
const MANY = Array.from({ length: 16 }, (_, n) => `did:plc:dj${n}`);

const FRIEND = 'did:plc:friend';

const HAMBURG = { $type: ADDRESS, locality: 'Hamburg', country: 'DE' } satisfies Address;

const HAMBURG_POINT = { latE6: 53_551_000, lngE6: 9_994_000 };

let t: Awaited<ReturnType<typeof createTestServices>>;

beforeEach(async () => {
	t = await createTestServices({
		admins: [ADMIN],
		capable: [ADMIN, DJ, HARBOUR, SAFFRON, DOCKS, FRIEND, ...MANY],
		flagOverrides: { spacePages: true }
	});
	await listedDj(t, ADMIN, DJ, { name: 'Neon Tide', handle: 'neon.test' });
});

afterEach(async () => {
	await t.audit.idle();
	await t.db.destroy();
});

/** `did` as a DJ Find DJs lists, named `name`, in `location`, with `performer` (techno unless given). */
async function djIn(
	did: string,
	name: string,
	location: Address,
	performer: PerformerSection = { genres: ['techno'] }
) {
	await listedDj(t, ADMIN, did, { name, performer });
	await t.profiles.save(await t.viewer(did), {
		basics: { name, location },
		performer,
		takesInquiries: true,
		avatar: 'keep',
		swap: (await t.profiles.get(did))!.cid
	});
}

/** The home page for booking DJs, while the socialHome flag is off. */
type Classic = Extract<PageServerData, { social: false }>;

/** The app as the home page reads it, with any of `services` in place of the directory's own. */
const app = (services: { performers?: PerformerSearch; shows?: ShowService; profiles?: ProfileService } = {}) => ({
	...t,
	...services,
	geocoder: { enabled: true },
	config: { publicUrl: 'https://localnetwork.computer' }
});

it('shows the newest DJs and the directory totals, with the tool cards and no captures', async () => {
	await listedDj(t, ADMIN, SAFFRON, { name: 'Saffron Social' });
	const data = await loadRoute<Classic>(load, { app: app(), url: '/' });

	expect(data.recent.map((item) => item.dj.profile.record.basics.name)).toEqual(['Saffron Social', 'Neon Tide']);
	expect(data.stats).toEqual({ listed: 2, cities: 1 });
	expect(data.genres).toEqual([expect.objectContaining({ value: 'techno', count: 2 })]);
	expect(data.cities).toHaveLength(1);
	expect(data.geocoder).toBe(true);
	expect(data.tools.map((tool) => tool.id)).toEqual(['locallibrary', 'localtoolbox']);
	expect(Object.keys(data.tools[0]).sort()).toEqual(['id', 'kind', 'lines', 'name', 'tagline']);
	expect(data.meta).toMatchObject({ url: 'https://localnetwork.computer/' });
	expect(await data.shows).toEqual([]);
	expect(await data.tracks).toEqual([]);
});

it('keeps only the top 14 genres and 8 cities', async () => {
	for (const [n, did] of MANY.entries())
		await djIn(did, `DJ ${n}`, { $type: ADDRESS, locality: `City ${n}`, country: 'DE' }, { genres: [`genre-${n}`] });

	const data = await loadRoute<Classic>(load, { app: app(), url: '/' });

	expect(data.genres).toHaveLength(14);
	expect(data.cities).toHaveLength(8);
});

it('still opens without the directory while HappyView is down', async () => {
	const offline = new HappyViewClient({
		url: 'http://happyview.test',
		fetch: async () => new Response('Service Unavailable', { status: 503 })
	});

	const performers = new PerformerSearch(t.core, offline, t.profiles);
	const data = await loadRoute<Classic>(load, { app: app({ performers }), url: '/' });

	expect(data).toMatchObject({ recent: [], stats: null, genres: [], cities: [] });
	expect(data.tools).toHaveLength(2);
});

it('fails the page on any other error', async () => {
	// SAFETY: the object inherits every member of the real service; only `search` is its own.
	const broken = Object.assign(Object.create(t.performers) as PerformerSearch, {
		search: async () => {
			throw new TypeError('broken');
		}
	});

	await expect(loadRoute<Classic>(load, { app: app({ performers: broken }), url: '/' })).rejects.toThrow('broken');
});

describe('with the social home on', () => {
	/** Next year, so the shows stay upcoming. */
	const YEAR = new Date().getUTCFullYear() + 1;

	const PICKED = { place: 'Berlin', lat: 52.52, lng: 13.405, radiusKm: 50 };

	const remembered = { ln_shows_place: JSON.stringify(PICKED) };

	type Social = Extract<PageServerData, { social: true }>;

	const home = async (init: Parameters<typeof loadRoute>[1] = {}) => {
		const data = await loadRoute<PageServerData>(load, { app: app(), url: '/', flags: { socialHome: true }, ...init });

		if (!data.social) throw new Error('expected the social home');

		return data;
	};

	const uris = async (shows: Promise<{ uri: string }[] | null> | null) =>
		(await shows)?.map((show) => show.uri) ?? null;

	/** The names of the DJs an area lists. */
	const names = (area: Awaited<Social['area']>) => area?.djs?.map(({ performer }) => performer.name);

	/** Neon Tide's show in Berlin, and Harbour Lights' in Hamburg. */
	let neon: StrongRef;

	let hamburg: StrongRef;

	beforeEach(async () => {
		const show = (name: string, location: Venue) => ({
			name,
			date: `${YEAR}-11-07`,
			start: '23:00',
			end: '06:00',
			venue: 'Halle Nord',
			location,
			cancelled: false
		});

		// The DJs' cities' points, which the directory measures their distances from.
		await givePoint(t, BERLIN);
		await givePoint(t, HAMBURG, HAMBURG_POINT);
		await djIn(HARBOUR, 'Harbour Lights', HAMBURG);

		neon = await t.shows.save(
			await t.viewer(DJ),
			`at://${DJ}/computer.localnetwork.profile/self`,
			show('Tidal Nights', { city: 'Berlin', country: 'DE', ...BERLIN_POINT })
		);
		hamburg = await t.shows.save(
			await t.viewer(HARBOUR),
			`at://${HARBOUR}/computer.localnetwork.profile/self`,
			show('Harbour Nights', { city: 'Hamburg', country: 'DE', ...HAMBURG_POINT })
		);
	});

	it('asks a first visitor to pick a place, with the charts', async () => {
		const data = await home();

		expect(data).toMatchObject({ social: true, picked: null, network: null, geocoder: true });
		expect(await data.area).toBeNull();
		expect(await data.tracks).toEqual([]);
		expect(data.meta).toMatchObject({ url: 'https://localnetwork.computer/' });
	});

	it('lists the shows and DJs near the place picked last', async () => {
		const data = await home({ cookies: remembered });
		const area = await data.area;

		expect(data.picked).toEqual(PICKED);
		expect(area?.place).toEqual(PICKED);
		expect(area?.shows?.map((show) => show.uri)).toEqual([neon.uri]);
		expect(area?.djs).toMatchObject([{ performer: { name: 'Neon Tide', href: '/@neon.test' } }]);
	});

	it("lists a DJ's shows near another place, and the DJ among who's playing there", async () => {
		const { loadData, cookies } = routeEvent({
			app: app(),
			url: '/?place=Hamburg&lat=53.551&lng=9.994',
			flags: { socialHome: true }
		});

		const data = await loadData<Social>(load);
		const area = await data.area;

		expect(area?.shows?.map((show) => [show.uri, show.performer.name])).toEqual([[hamburg.uri, 'Harbour Lights']]);
		expect(names(area)).toEqual(['Harbour Lights']);
		expect(cookies.options.get('ln_shows_place')).toMatchObject({ path: '/' });
	});

	it("says what's offline while HappyView is down", async () => {
		const offline = new HappyViewClient({
			url: 'http://happyview.test',
			fetch: async () => new Response('', { status: 503 })
		});

		const performers = new PerformerSearch(t.core, offline, t.profiles);
		const shows = new ShowService(t.core, t.performerRegistry, offline, t.indexedRepo, 0);
		const data = await home({ app: app({ performers, shows }), cookies: remembered });

		expect(await data.area).toMatchObject({ place: PICKED, shows: null, djs: null });
	});

	it("leads a viewer with their network's shows, then what's near their home city without those", async () => {
		const fan = await t.viewer(FRIEND);

		await t.follows.follow(fan, (await t.profiles.get(DJ))!);
		await t.profiles.save(fan, {
			basics: { name: 'Fan', location: BERLIN },
			avatar: 'keep',
			swap: null
		});

		const data = await home({
			viewer: fan,
			cookies: { ln_shows_place: JSON.stringify({ ...PICKED, place: 'Hamburg', lat: 53.551, lng: 9.994 }) }
		});

		const area = await data.area;

		expect(await uris(data.network)).toEqual([neon.uri]);
		expect(area?.place).toEqual({ place: 'Berlin', lat: 52.52, lng: 13.405, radiusKm: 50 });
		expect(area?.shows).toEqual([]);
	});

	it('leaves the DJs a viewer follows out of the ones near them', async () => {
		const fan = await t.viewer(FRIEND);
		await listedDj(t, ADMIN, SAFFRON, { name: 'Saffron Social' });

		await t.follows.follow(fan, (await t.profiles.get(SAFFRON))!);

		const signedIn = await (await home({ viewer: fan, cookies: remembered })).area;
		const signedOut = await (await home({ cookies: remembered })).area;

		expect(names(signedIn)).toEqual(['Neon Tide']);
		expect(names(signedOut)?.sort()).toEqual(['Neon Tide', 'Saffron Social']);
	});

	it('uses the place picked last for a viewer with no home city, and nothing without one', async () => {
		const fan = await t.viewer(FRIEND);
		const picked = await home({ viewer: fan, cookies: remembered });
		const none = await home({ viewer: fan });

		expect(await uris(picked.network)).toEqual([]);
		expect((await picked.area)?.place).toEqual(PICKED);
		expect(await none.area).toBeNull();
	});

	it('uses the place picked last for a viewer whose home city has no point', async () => {
		const fan = await t.viewer(FRIEND);
		const leipzig = { $type: ADDRESS, locality: 'Leipzig', country: 'DE' };
		await t.profiles.save(fan, { basics: { name: 'Fan', location: leipzig }, avatar: 'keep', swap: null });

		const elsewhere = { ...PICKED, place: 'Hamburg', lat: 53.551, lng: 9.994 };
		const data = await home({ viewer: fan, cookies: { ln_shows_place: JSON.stringify(elsewhere) } });

		expect((await data.area)?.place).toEqual(elsewhere);
	});

	it("falls back to the place picked when the viewer's profile can't be read", async () => {
		const fan = await t.viewer(FRIEND);
		const warned: string[] = [];

		// SAFETY: the object inherits every member of the real service; only `get` is its own.
		const profiles = Object.assign(Object.create(t.profiles) as ProfileService, {
			get: async () => {
				throw new Error('down');
			}
		});

		const log = { ...silentLogger, warn: (message: string) => void warned.push(message) };
		const data = await home({ app: app({ profiles }), viewer: fan, cookies: remembered, log });

		expect((await data.area)?.place).toEqual(PICKED);
		expect(warned).toEqual(["couldn't read the viewer's home city"]);
	});

	describe('a performer near the place with a mix', () => {
		it('links their first mix to their page', async () => {
			const mix = { title: 'Dock closing', url: 'https://soundcloud.com/docks/closing' };
			await djIn(DOCKS, 'Dock Lights', HAMBURG, { genres: ['techno'], mixes: [mix] });

			const area = await (await home({ url: '/?place=Hamburg&lat=53.551&lng=9.994' })).area;
			const docks = area?.djs?.find(({ performer }) => performer.name === 'Dock Lights');

			expect(docks?.mix).toEqual({ title: 'Dock closing', href: docks?.performer.href });
			expect(area?.djs?.find(({ performer }) => performer.name === 'Harbour Lights')?.mix).toBeNull();
		});
	});
});
