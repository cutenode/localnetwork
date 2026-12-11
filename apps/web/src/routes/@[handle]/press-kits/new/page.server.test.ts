import { afterEach, beforeEach, expect, it } from 'vitest';
import { DJ, kitPageApp, pressKitServices, STRANGER } from '#lib/server/testing/press-kits.ts';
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

/** What a new press kit's page under DJ's profile loads for `did`. */
const open = async (did: string) =>
	loadRoute<PageServerData>(load, {
		app: kitPageApp(f.t),
		viewer: await f.t.viewer(did),
		url: '/@dj.test/press-kits/new',
		params: { handle: 'dj.test' }
	});

it('opens an empty press kit for the DJ, under their profile', async () => {
	expect(await open(DJ)).toMatchObject({
		name: 'Neon Tide',
		href: '/@dj.test',
		mixesHref: '/dashboard/profile',
		meta: { title: 'Editing New press kit', noindex: true }
	});
});

it("is a 404 for someone who doesn't manage their press kits", async () => {
	await expect(open(STRANGER)).rejects.toMatchObject({ status: 404 });
});

/** A new press kit's form, filled in as its people would. */
const form = { title: 'Festivals', headline: 'Big rooms, long sets', preset: 'review', longBio: 'The long bio' };

/** What `action` does with `fields` as `did`: what it returns, or the redirect it rejects with. */
const submit = async (action: 'save' | 'publish', did: string, fields: Record<string, string>) =>
	callRoute(actions[action], {
		app: kitPageApp(f.t),
		viewer: await f.t.viewer(did),
		url: `/@dj.test/press-kits/new?/${action}`,
		params: { handle: 'dj.test' },
		form: fields
	});

it("saves the form as the viewer's draft and opens it", async () => {
	const saving = submit('save', DJ, form);
	await expect(saving).rejects.toMatchObject({ status: 303 });
	const { drafts } = await f.t.epks.dashboard(f.team);

	expect(drafts.map((draft) => ({ author: draft.author.did, title: draft.changes.title }))).toEqual([
		{ author: DJ, title: 'Festivals' }
	]);
	// The draft's key is only known once it's saved.
	await expect(saving).rejects.toMatchObject({
		location: `/@dj.test/press-kits/${drafts[0].rkey}?edit&notice=saved`
	});
});

it('publishes the form and opens the press kit under the key it was published as', async () => {
	const publishing = submit('publish', DJ, form);
	await expect(publishing).rejects.toMatchObject({ status: 303 });
	const [epk] = await f.t.epks.forTeam(f.team);

	expect(epk.record).toMatchObject({ title: 'Festivals', headline: 'Big rooms, long sets' });
	// The press kit's key is only known once it's published.
	await expect(publishing).rejects.toMatchObject({
		location: `/@dj.test/press-kits/${epk.rkey}?edit&notice=published`
	});
});

it('gives the form back with what was wrong when it has no name', async () => {
	expect(await submit('publish', DJ, { ...form, title: '' })).toMatchObject({
		status: 400,
		data: {
			error: 'Give the press kit a name, like “Clubs” or “Festivals”',
			values: { title: '', headline: 'Big rooms, long sets', longBio: 'The long bio' }
		}
	});
	expect(await f.t.epks.dashboard(f.team)).toEqual({ kits: [], drafts: [] });
});

it("refuses someone who doesn't manage their press kits", async () => {
	await expect(submit('save', STRANGER, form)).rejects.toMatchObject({ status: 403 });
});
