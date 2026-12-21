import { afterEach, beforeEach, expect, it } from 'vitest';
import { sampleReport } from '#lib/mix/sample.ts';
import { mixPageServices } from '#lib/server/testing/mixes.ts';
import { ADMIN, DJ, STRANGER } from '#lib/server/testing/press-kits.ts';
import { callRoute, loadRoute, routeEvent } from '#lib/testing/route-event.ts';
import type { Viewer } from '#lib/types.ts';
import type { PageServerData } from './$types';
import { actions, load } from './+page.server.ts';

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

it('gives the DJ edit mode on their own mix, and opens its fields at ?edit', async () => {
	const dj = await f.t.viewer(DJ);
	const profile = (await f.t.profiles.get(DJ))!;
	const viewing = await loadRoute<PageServerData>(load, event('2', dj));

	expect(viewing).toMatchObject({
		subject: { kind: 'profile', uri: `${profile.uri}#mix-2` },
		can: ['page.edit'],
		role: 'owner',
		editing: false,
		version: profile.cid,
		editor: null
	});

	const editing = await loadRoute<PageServerData>(load, { ...event('2', dj), url: '/@dj.test/mixes/2?edit' });

	expect(editing).toMatchObject({
		editing: true,
		editor: {
			values: {
				mixTitle: 'Warehouse',
				mixUrl: 'https://mixes.test/warehouse',
				mixDuration: '',
				mixYear: '',
				mixSet: `${f.set.uri} ${f.set.cid}`
			}
		}
	});
	expect((await editing.editor?.sets)?.map((set) => set.uri)).toEqual([f.set.uri]);
});

it('gives nobody else edit mode, staff included, since only the DJ can write their profile', async () => {
	for (const viewer of [null, await f.t.viewer(STRANGER), await f.t.viewer(ADMIN)]) {
		const data = await loadRoute<PageServerData>(load, { ...event('1', viewer), url: '/@dj.test/mixes/1?edit' });

		expect(data).not.toHaveProperty('role');
		expect(data).not.toHaveProperty('editor');
	}
});

/** Posts the `n`th mix's save as `viewer` (DJ by default), with `form`. */
const save = async (n: string, form: Record<string, string>, viewer: string = DJ) =>
	callRoute(actions.save, {
		...event(n, await f.t.viewer(viewer)),
		url: `/@dj.test/mixes/${n}?edit&/save`,
		form: { cid: (await f.t.profiles.get(DJ))!.cid, ...form }
	});

const fields = {
	mixTitle: 'Warehouse, extended',
	mixUrl: 'mixes.test/warehouse-ext',
	mixDuration: '95',
	mixYear: '2026'
};

it("saves the mix's fields to its DJ's profile, leaving the other mixes and fields as they were", async () => {
	const before = (await f.t.profiles.get(DJ))!.record;
	const [first, second, third] = before.performer!.mixes!;

	await expect(save('2', { ...fields, mixSet: '' })).rejects.toMatchObject({
		status: 303,
		location: '/@dj.test/mixes/2'
	});

	const after = (await f.t.profiles.get(DJ))!.record;

	expect(after.performer?.mixes).toEqual([
		first,
		{
			title: 'Warehouse, extended',
			url: 'https://mixes.test/warehouse-ext',
			durationMinutes: 95,
			year: 2026,
			tracklist: second.tracklist
		},
		third
	]);
	expect(after.performer?.genres).toEqual(before.performer?.genres);
	expect(after).toMatchObject({ basics: before.basics, takesInquiries: true });
});

it("keeps the mix's card colors, which its page doesn't edit", async () => {
	const { record, cid } = (await f.t.profiles.get(DJ))!;
	const cardColors = { background: '#101820', accent: '#f2aa4c' };

	const {
		basics: { avatar: _avatar, ...basics },
		performer
	} = record;

	const mixes = performer!.mixes!.with(1, { ...performer!.mixes![1], cardColors });

	await f.t.profiles.save(await f.t.viewer(DJ), {
		basics,
		performer: { ...performer, mixes },
		takesInquiries: true,
		avatar: 'keep',
		swap: cid
	});

	await expect(save('2', { ...fields, mixSet: '' })).rejects.toMatchObject({ status: 303 });

	const [, second] = await f.mixes();

	expect(second).toMatchObject({ title: 'Warehouse, extended', cardColors });
});

it('keeps the set a mix links, and drops a length and year left empty', async () => {
	const linked = `${f.set.uri} ${f.set.cid}`;

	await expect(save('2', { ...fields, mixSet: linked })).rejects.toMatchObject({ status: 303 });
	await expect(save('2', { ...fields, mixDuration: '', mixYear: '', mixSet: linked })).rejects.toMatchObject({
		status: 303
	});

	const [, second] = await f.mixes();

	expect(second).toMatchObject({ set: { uri: f.set.uri, cid: f.set.cid } });
	expect(second).not.toHaveProperty('durationMinutes');
	expect(second).not.toHaveProperty('year');
});

it("refuses a mix without a link, or with another of its mixes' link, at that field", async () => {
	expect(await save('1', { mixTitle: 'Late Room', mixUrl: ' ' })).toMatchObject({
		status: 400,
		data: { error: 'Add a link to the mix', field: { name: 'mixUrl' }, values: { mixTitle: 'Late Room' } }
	});
	expect(await save('1', { mixTitle: 'Late Room', mixUrl: 'https://mixes.test/warehouse' })).toMatchObject({
		status: 400,
		data: { error: 'Another of your mixes has this link', field: { name: 'mixUrl' } }
	});
	expect((await f.mixes())[0].url).toBe('https://mixes.test/late-room');
});

it('hands back the latest mix when the profile changed since the form opened', async () => {
	const result = await callRoute(actions.save, {
		...event('1', await f.t.viewer(DJ)),
		url: '/@dj.test/mixes/1?edit&/save',
		form: { cid: 'bafystale', ...fields }
	});

	expect(result).toMatchObject({
		status: 409,
		data: { conflict: { version: (await f.t.profiles.get(DJ))!.cid, values: { mixTitle: 'Late Room' } } }
	});
});

it("refuses anyone else's save, and a mix that isn't there", async () => {
	await expect(save('1', fields, STRANGER)).rejects.toMatchObject({ status: 403 });
	await expect(save('1', fields, ADMIN)).rejects.toMatchObject({ status: 403 });
	await expect(save('9', fields)).rejects.toMatchObject({ status: 404 });
	await expect(
		callRoute(actions.save, { ...event('1'), url: '/@dj.test/mixes/1?edit&/save', form: fields })
	).rejects.toMatchObject({ status: 303, location: expect.stringContaining('/login') });
});
