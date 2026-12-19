import { afterEach, beforeEach, expect, it } from 'vitest';
import { HappyViewClient } from '#lib/server/happyview/client.ts';
import { PerformerSearch } from '#lib/server/services/performers.ts';
import { listedDj } from '#lib/server/testing/performers.ts';
import { ADMIN, FRIEND, pressKitServices } from '#lib/server/testing/press-kits.ts';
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
	streams.push(data.stats);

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
	const data = await loaded({ app: app(), url: '/for' });

	expect(data.meta).toMatchObject({ title: 'Who Local Network is for', url: 'https://localnetwork.test/for' });
});

it("streams the directory's totals", async () => {
	await listedDj(f.t, ADMIN, FRIEND, {
		name: 'Halflight',
		location: { $type: ADDRESS, locality: 'Leeds', country: 'GB' }
	});

	const data = await loaded({ app: app(), url: '/for' });

	// The fixture's DJ in Berlin, and the DJ just listed in Leeds.
	expect(await data.stats).toEqual({ djs: 2, cities: 2 });
});

it('still opens while HappyView is down', async () => {
	const offline = new HappyViewClient({
		url: 'http://happyview.test',
		fetch: async () => new Response('Service Unavailable', { status: 503 })
	});

	const data = await loaded({ app: app(new PerformerSearch(f.t.core, offline, f.t.profiles)), url: '/for' });

	expect(await data.stats).toBeNull();
});
