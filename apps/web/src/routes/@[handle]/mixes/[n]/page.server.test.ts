import { afterEach, beforeEach, expect, it } from 'vitest';
import { sampleReport } from '#lib/mix/sample.ts';
import { mixPageServices } from '#lib/server/testing/mixes.ts';
import { ADMIN, DJ, STRANGER } from '#lib/server/testing/press-kits.ts';
import { callRoute, loadRoute, routeEvent } from '#lib/testing/route-event.ts';
import type { Viewer } from '#lib/types.ts';
import type { PageServerData } from './$types';
import { load } from './+page.server.ts';

let f: Awaited<ReturnType<typeof mixPageServices>>;

beforeEach(async () => {
	f = await mixPageServices();
});

afterEach(async () => {
	await f.t.audit.idle();
	await f.t.db.destroy();
});

/** The event for DJ's `n`th mix's page at `handle`, as `viewer` opens it. */
const event = (n: string, viewer: Viewer | null = null, handle = 'dj.test') => ({
	app: f.app(),
	viewer,
	params: { handle, n },
	url: `/@${handle}/mixes/${n}`
});

const mixPage = (n: string, viewer: Viewer | null = null, handle = 'dj.test') =>
	loadRoute<PageServerData>(load, event(n, viewer, handle));

it("shows a DJ's mix with its tracklist, its player and its page's head, cached for five minutes", async () => {
	const { loadData, headers, locals } = routeEvent(event('1'));
	const data = await loadData<PageServerData>(load);
	const profile = (await f.t.profiles.get(DJ))!;

	expect(data).toMatchObject({
		performer: { name: 'Neon Tide', href: '/@dj.test', avatarUrl: null },
		mix: { title: 'Late Room', url: 'https://mixes.test/late-room' },
		n: 1,
		sets: undefined
	});
	expect(data.report.plays).toHaveLength(sampleReport.plays.length);
	expect(await data.source).toBeNull();
	expect(data.meta).toMatchObject({
		title: 'Late Room by Neon Tide',
		url: 'https://localnetwork.test/@dj.test/mixes/1',
		type: 'music.song',
		image: { url: `https://localnetwork.test/og/dj/${DJ}/mixes/1/${profile.cid}.png` }
	});
	expect(data.meta.noindex).toBeFalsy();
	expect(headers['cache-control']).toBe('public, max-age=300');
	expect(locals).toMatchObject({
		crawlerHead: expect.stringMatching(
			new RegExp(
				[
					`<meta name="at:canonical" content="${profile.uri}" />`,
					`<meta name="at:author" content="at://${DJ}" />`,
					'"@type":"MusicRecording","name":"Late Room"'
				].join('.*')
			)
		)
	});
});

it("keeps a signed-in viewer's page out of shared caches", async () => {
	const { loadData, headers } = routeEvent(event('1', await f.t.viewer(STRANGER)));

	await loadData<PageServerData>(load);

	expect(headers['cache-control']).toBe('private, max-age=300');
});

it('keeps no copy for the DJ and staff, who can change it', async () => {
	for (const did of [DJ, ADMIN]) {
		const { loadData, headers } = routeEvent(event('1', await f.t.viewer(did)));

		await loadData<PageServerData>(load);

		expect(headers['cache-control']).toBe('no-store');
	}
});

it("hides a mix while the DJ's account isn't active, and says so once it's deleted", async () => {
	await f.managersAre('takendown', 'active');
	await expect(mixPage('1')).rejects.toMatchObject({ status: 404, body: { title: "@dj.test isn't active" } });

	await f.managersAre('deleted', 'active');
	await expect(mixPage('1')).rejects.toMatchObject({ status: 410, body: { title: '@dj.test was deleted' } });
});

it('streams the set a mix links, and names it in the head', async () => {
	const { loadData, locals } = routeEvent(event('2'));
	const data = await loadData<PageServerData>(load);

	expect([...((await data.sets)?.keys() ?? [])]).toEqual([f.set.uri]);
	expect(locals).toMatchObject({ crawlerHead: expect.stringContaining(f.set.uri) });
});

it("is a 404 for a mix that isn't there or has no tracklist, or a profile without the performer section", async () => {
	for (const n of ['0', '1.5', 'x', '3', '4'])
		await expect(mixPage(n)).rejects.toMatchObject({ status: 404, body: { message: expect.any(String) } });

	await f.t.profiles.save(await f.t.viewer(DJ), {
		basics: { name: 'Neon Tide' },
		avatar: 'keep',
		swap: (await f.t.profiles.get(DJ))!.cid
	});

	await expect(mixPage('1')).rejects.toMatchObject({ status: 404 });
});

it('is a 404 at an account with no profile', async () => {
	await expect(mixPage('1', null, 'stranger.test')).rejects.toMatchObject({
		status: 404,
		body: { message: 'No mix here' }
	});
});

it("sends the DJ's DID on to their handle, keeping the mix", async () => {
	await expect(mixPage('1', null, DJ)).rejects.toMatchObject({ status: 302, location: '/@dj.test/mixes/1' });
});

it("answers with the tracklist's own error when it can't be fetched", async () => {
	const [first] = await f.mixes();

	f.t.net.blobs.delete(first.tracklist?.ref.$link ?? '');

	await expect(mixPage('1')).rejects.toMatchObject({
		status: 502,
		body: { message: 'This tracklist could not be fetched right now.' }
	});
});

it('lets an unexpected failure through as it is', async () => {
	const failing = new Error('database is locked');

	const tracklists = {
		published: async () => {
			throw failing;
		}
	};

	await expect(callRoute(load, { ...event('1'), app: { ...f.app(), tracklists } })).rejects.toBe(failing);
});
