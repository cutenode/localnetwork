import { afterEach, beforeEach, expect, it } from 'vitest';
import { shortDid } from '#lib/format.ts';
import { listedDj } from '#lib/server/testing/performers.ts';
import { ADMIN, CODJ, DJ, kitPageApp, PROMOTER, pressKitServices, preset } from '#lib/server/testing/press-kits.ts';
import { callRoute, loadRoute } from '#lib/testing/route-event.ts';
import type { PageServerData } from './$types';
import { actions, load } from './+page.server.ts';

let f: Awaited<ReturnType<typeof pressKitServices>>;

beforeEach(async () => {
	f = await pressKitServices();
});

afterEach(async () => {
	await f.t.audit.idle();
	await f.t.db.destroy();
});

/** The page for `did`, with every performer's streamed parts settled, so none reads the database after a test. */
const open = async (did: string) => {
	const data = await loadRoute<PageServerData>(load, {
		app: kitPageApp(f.t),
		viewer: await f.t.viewer(did),
		url: '/dashboard/press-kits'
	});

	await Promise.all(data.teams.flatMap((team) => [team.dashboard, team.waiting, team.views]));

	return data;
};

it("lists the press kits of every performer someone manages them for, another DJ's too", async () => {
	await f.publish(DJ);

	const data = await open(CODJ);

	expect(data.teams.map((team) => [team.name, team.href])).toEqual([['Neon Tide', f.team.href]]);
	expect((await data.teams[0].dashboard).kits.map((kit) => kit.epk.record.title)).toEqual(['Clubs']);
});

it('tells apart two DJs of the same name by their handle, so a new kit goes to the right one', async () => {
	const own = await listedDj(f.t, ADMIN, CODJ, { name: 'neon tide', handle: 'codj.test' });

	const details = Object.fromEntries((await open(CODJ)).teams.map((team) => [team.uri, team.detail]));

	expect(details).toEqual({ [own]: '@codj.test', [f.team.uri]: shortDid(DJ) });
});

it("leaves out someone's own press kits until their profile has the DJ section", async () => {
	expect((await open(PROMOTER)).teams).toEqual([]);
	expect((await open(DJ)).teams.map((team) => team.uri)).toEqual([f.team.uri]);
});

it("lists who's waiting to hear about one of a performer's press kits", async () => {
	const epk = await f.publish(DJ);
	await f.t.epks.request(await f.t.viewer(PROMOTER), f.kit(epk), {});

	expect(await (await open(CODJ)).teams[0].waiting).toMatchObject([
		{ epk: { rkey: epk.rkey, title: 'Clubs' }, requester: { did: PROMOTER } }
	]);
});

it('deletes a receipt only for someone who manages the press kits of the performer the form names', async () => {
	await expect(
		callRoute(actions.forgetView, {
			app: kitPageApp(f.t),
			viewer: await f.t.viewer(PROMOTER),
			url: '/dashboard/press-kits?/forgetView',
			form: { performer: f.team.uri, view: 'nothing' }
		})
	).rejects.toMatchObject({ status: 403 });
});

it('deletes a receipt of a view for someone who manages the press kits, once', async () => {
	const epk = await f.publish(DJ, { access: preset('open') });
	await f.t.epks.request(await f.t.viewer(PROMOTER), f.kit(epk), {});
	await f.t.epkViews.record(f.kit(epk), await f.t.viewer(PROMOTER));
	const [view] = await f.t.epkViews.list(f.team);

	const forget = async (performer: string) =>
		callRoute(actions.forgetView, {
			app: kitPageApp(f.t),
			viewer: await f.t.viewer(CODJ),
			url: '/dashboard/press-kits?/forgetView',
			form: { performer, view: view.id }
		});

	expect(await forget(f.team.uri)).toEqual({ success: 'View deleted.' });
	expect(await f.t.epkViews.list(f.team)).toEqual([]);
	expect(await forget(f.team.uri)).toMatchObject({ status: 404, data: { error: 'That view is already gone' } });
	await expect(forget('at://did:plc:nobody/fm.localnetwork.performer/self')).rejects.toMatchObject({ status: 404 });
});
