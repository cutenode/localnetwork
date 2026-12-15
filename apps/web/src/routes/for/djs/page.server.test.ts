import { afterEach, beforeEach, expect, it } from 'vitest';
import { HappyViewClient } from '#lib/server/happyview/client.ts';
import { PerformerSearch } from '#lib/server/services/performers.ts';
import { listedDj } from '#lib/server/testing/performers.ts';
import { ADMIN, FRIEND, pressKitServices, STRANGER } from '#lib/server/testing/press-kits.ts';
import { loadRoute } from '#lib/testing/route-event.ts';
import type { PageServerData } from './$types';
import { load } from './+page.server.ts';
import { ADDRESS } from '#lib/places.ts';

let f: Awaited<ReturnType<typeof pressKitServices>>;

/** What the loads streamed, which every test waits for before the database goes. */
const streams: Promise<unknown>[] = [];

/** The page's data, its streams kept to wait for. */
const loaded = async (init: Parameters<typeof loadRoute>[1]) => {
	const data = await loadRoute<PageServerData>(load, init);
	streams.push(data.directory, data.shows, data.tracks);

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
	config: { publicUrl: 'https://localnetwork.test' }
});

it("describes the page for search engines and link previews at the site's own address", async () => {
	const data = await loaded({ app: app(), url: '/for/djs' });

	expect(data).toMatchObject({
		meta: {
			title: 'For DJs',
			description: 'Get listed so promoters near you can find and book you.',
			url: 'https://localnetwork.test/for/djs'
		}
	});
});

it('shows a listing with enough filled in, and the directory totals', async () => {
	// The filled-in listing first, so the newest one is bare and only the pick finds it.
	await listedDj(f.t, ADMIN, FRIEND, {
		name: 'Filled In',
		location: { $type: ADDRESS, locality: 'Leeds', country: 'GB' },
		performer: { tagline: 'Late-night jungle', genres: ['jungle'], fees: [{ tier: 'established' }] }
	});
	await listedDj(f.t, ADMIN, STRANGER, {
		name: 'Bare',
		location: { $type: ADDRESS, locality: 'Leeds', country: 'GB' }
	});

	const directory = await (await loaded({ app: app(), url: '/for/djs' })).directory;

	expect(directory?.example).toMatchObject({
		kind: 'dj',
		dj: { profile: { record: { basics: { name: 'Filled In' } } } }
	});
	expect(directory).toMatchObject({ djs: 3, cities: 2 });
});

it('falls back to the newest listing when none is filled in', async () => {
	const directory = await (await loaded({ app: app(), url: '/for/djs' })).directory;

	expect(directory?.example).toMatchObject({
		kind: 'dj',
		dj: { profile: { did: f.team.ref.kind === 'dj' ? f.team.ref.did : '' } }
	});
});

it('still opens while HappyView is down', async () => {
	const offline = new HappyViewClient({
		url: 'http://happyview.test',
		fetch: async () => new Response('Service Unavailable', { status: 503 })
	});

	const data = await loaded({
		app: app(new PerformerSearch(f.t.core, offline, f.t.profiles)),
		url: '/for/djs'
	});

	expect(await data.directory).toBeNull();
});

it("streams the next shows and the month's most played tracks, with two locallibrary captures", async () => {
	const data = await loaded({ app: app(), url: '/for/djs' });

	expect(await data.shows).toEqual([]);
	expect(await data.tracks).toEqual([]);
	expect(data.captures.map((shown) => shown.line)).toEqual([
		'Keeps every copy of your library identical to the drive you export to, My Settings included',
		expect.stringMatching(/./)
	]);
	expect(
		data.captures.every(({ capture }) =>
			Object.keys(capture.picture.sources).every((format) => ['avif', 'webp'].includes(format))
		)
	).toBe(true);
});
