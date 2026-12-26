import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { EpkView } from '#lib/epk.ts';
import { ForbiddenError } from '#lib/server/core.ts';
import { HappyViewError } from '#lib/server/happyview/client.ts';
import { liftedLabel, TAKEDOWN_REASON, takedownLabel } from '#lib/server/testing/labels.ts';
import {
	ADMIN,
	CODJ,
	DJ,
	kitPageApp,
	PROMOTER,
	pressKitServices,
	STRANGER,
	values
} from '#lib/server/testing/press-kits.ts';
import { callRoute, loadRoute, routeEvent } from '#lib/testing/route-event.ts';
import type { PageServerData } from './$types';
import { actions, load } from './+page.server.ts';

let f: Awaited<ReturnType<typeof pressKitServices>>;

beforeEach(async () => {
	f = await pressKitServices();
});

afterEach(async () => {
	vi.restoreAllMocks();
	await f.t.audit.idle();
	await f.t.db.destroy();
});

/** What DJ's press kit page `rkey` loads for `did` (signed out without one), with `query`, at `handle`. */
const open = async (did: string | null, rkey: string, query = '', handle = 'dj.test') =>
	loadRoute<PageServerData>(load, {
		app: kitPageApp(f.t),
		viewer: did ? await f.t.viewer(did) : null,
		url: `/@${handle}/press-kits/${rkey}${query}`,
		params: { handle, rkey }
	});

it("shows a DJ's press kit under their profile, as a DJ", async () => {
	const epk = await f.publish(DJ);

	expect(await open(STRANGER, epk.rkey)).toMatchObject({
		name: 'Neon Tide',
		href: '/@dj.test',
		editor: null,
		view: { epk: { rkey: epk.rkey }, access: { kind: 'canAsk' }, performer: { name: 'Neon Tide', kind: 'DJ' } },
		meta: { title: 'Neon Tide: Clubs', url: `https://localnetwork.test/@dj.test/press-kits/${epk.rkey}` }
	});
});

it("shows the press kit's card over its first photo, and describes it from its public part for search engines", async () => {
	const photo = await f.photo(DJ, 'Neon Tide live');
	const epk = await f.publish(DJ, { photos: [photo] });

	const { loadData, locals } = routeEvent({
		app: kitPageApp(f.t),
		url: `/@dj.test/press-kits/${epk.rkey}`,
		params: { handle: 'dj.test', rkey: epk.rkey }
	});

	expect((await loadData<PageServerData>(load)).meta.image).toMatchObject({
		url: `https://localnetwork.test/og/press-kit/${epk.rkey}/${epk.cid}.png`,
		alt: 'Neon Tide, Rolling techno for late rooms, over their press photo: Neon Tide live'
	});

	expect(locals).toMatchObject({
		crawlerHead: expect.stringMatching(
			new RegExp(
				[
					'"@type":"ProfilePage","name":"Clubs","url":"https://localnetwork\\.test/@dj\\.test/press-kits/',
					'"mainEntity":\\{"@type":"MusicGroup","name":"Neon Tide","url":"https://localnetwork\\.test/@dj\\.test"'
				].join('.*')
			)
		)
	});
	// Nothing from the private part.
	expect(locals).toMatchObject({ crawlerHead: expect.not.stringMatching(/book@dj\.test|The long bio/) });
});

it('sends the DJ to their profile form for mixes, and anyone else who manages them to the profile', async () => {
	const epk = await f.publish(DJ);

	expect(await open(DJ, epk.rkey, '?edit')).toMatchObject({
		editor: { title: 'Clubs' },
		mixesHref: '/@me?edit'
	});
	expect(await open(CODJ, epk.rkey, '?edit')).toMatchObject({ editor: { title: 'Clubs' }, mixesHref: '/@dj.test' });
});

it('sends an address by DID on to the handle, keeping the press kit part', async () => {
	const epk = await f.publish(DJ);

	await expect(open(null, epk.rkey, '?edit', DJ)).rejects.toMatchObject({
		status: 302,
		location: `/@dj.test/press-kits/${epk.rkey}?edit`
	});
});

it('shows the rest of the press kit to whoever manages it, and to someone let in', async () => {
	const epk = await f.publish(DJ);
	await f.t.epks.invite(await f.t.viewer(DJ), f.kit(epk), PROMOTER);

	expect(await open(STRANGER, epk.rkey)).toMatchObject({ view: { access: { kind: 'canAsk' }, content: null } });
	expect(await open(CODJ, epk.rkey)).toMatchObject({
		view: { access: { kind: 'manager' }, content: { bio: 'The long bio', techRider: '2x CDJ-3000' } }
	});
	expect(await open(PROMOTER, epk.rkey)).toMatchObject({
		view: { access: { kind: 'granted' }, content: { contact: { email: 'book@dj.test' } } }
	});
});

it('keeps the rest from someone who only asked', async () => {
	const epk = await f.publish(DJ);
	await f.t.epks.request(await f.t.viewer(PROMOTER), f.kit(epk), {});

	expect(await open(PROMOTER, epk.rkey)).toMatchObject({ view: { access: { kind: 'pending' }, content: null } });
});

it("is a 404 for a press kit Bluesky's moderation service took down, telling only staff why, until it's lifted", async () => {
	const epk = await f.publish(DJ);
	f.t.labels.push(takedownLabel(epk.uri));

	await expect(open(STRANGER, epk.rkey)).rejects.toMatchObject({
		status: 404,
		body: { message: 'Press kit not found', reason: undefined }
	});
	await expect(open(ADMIN, epk.rkey)).rejects.toMatchObject({ status: 404, body: { reason: TAKEDOWN_REASON } });

	f.t.labels.push(liftedLabel(epk.uri));
	expect(await open(STRANGER, epk.rkey)).toMatchObject({ view: { epk: { rkey: epk.rkey } } });
});

it("is a 404 for a press kit the DJ doesn't have", async () => {
	await expect(open(STRANGER, '3lbnxyk5m2s2a')).rejects.toMatchObject({ status: 404 });
});

it('shows the press kit to someone signed out who asks for its editor', async () => {
	const epk = await f.publish(DJ);

	expect(await open(null, epk.rkey, '?edit')).toMatchObject({ editor: null, view: { epk: { rkey: epk.rkey } } });
});

it('passes on a failure to read who manages the press kits, instead of showing the press kit', async () => {
	const epk = await f.publish(DJ);
	vi.spyOn(f.t.teams, 'assertActs').mockRejectedValue(new HappyViewError(503, 'down'));

	await expect(open(CODJ, epk.rkey, '?edit')).rejects.toBeInstanceOf(HappyViewError);
});

/** The editor's address for the press kit `rkey`, with `query` after `?edit`. */
const editing = (rkey: string, query = '') => `/@dj.test/press-kits/${rkey}?edit${query}`;

/** The editor's form for `epk` as it opens on the published version, with `fields` changed. */
const kitForm = (epk: EpkView, fields: Record<string, string | string[]> = {}) => ({
	cid: epk.cid,
	title: epk.record.title,
	headline: epk.record.headline ?? '',
	preset: 'review',
	longBio: 'The long bio',
	...fields
});

/** What the editor's `action` does for `did` on `rkey` with `form`: what it returns, or the redirect it rejects with. */
const submit = async (
	action: 'save' | 'publish' | 'resolve' | 'discard' | 'delete',
	did: string,
	rkey: string,
	form: Record<string, string | string[]> = {}
) =>
	callRoute(actions[action], {
		app: kitPageApp(f.t),
		viewer: await f.t.viewer(did),
		url: editing(rkey, `&/${action}`),
		params: { handle: 'dj.test', rkey },
		form
	});

/** DJ's draft of `epk` with its headline changed, and CODJ's headline published over it since. */
async function conflicting(epk: EpkView) {
	await f.t.epks.drafts.save(await f.t.viewer(DJ), f.team, {
		rkey: epk.rkey,
		cid: epk.cid,
		values: values({ headline: "DJ's headline" })
	});

	return f.publish(CODJ, { headline: "CODJ's headline" }, epk.rkey);
}

/** The headline the press kit `rkey` has published now. */
const headline = async (rkey: string) => (await f.t.epks.get(f.team, rkey))?.epk.record.headline;

it('opens the editor with the requests waiting and the notice it came back with', async () => {
	const epk = await f.publish(DJ);
	await f.t.epks.request(await f.t.viewer(PROMOTER), f.kit(epk), {});

	expect((await open(DJ, epk.rkey, '?edit&notice=published')).editor).toMatchObject({
		epk: { rkey: epk.rkey },
		title: 'Clubs',
		draft: null,
		others: [],
		values: { cid: epk.cid, title: 'Clubs', headline: 'Rolling techno for late rooms' },
		waiting: 1,
		notice: 'Published.'
	});
});

it("counts only the requests still waiting, and ignores a notice it doesn't know", async () => {
	const epk = await f.publish(DJ);
	await f.t.epks.request(await f.t.viewer(PROMOTER), f.kit(epk), {});
	const [request] = await f.t.epks.requests(epk);
	await f.t.epks.decide(await f.t.viewer(DJ), f.kit(epk), request.uri, 'decline');

	expect((await open(DJ, epk.rkey, '?edit&notice=hacked')).editor).toMatchObject({ waiting: 0, notice: null });
});

it("opens on the viewer's own draft, and lists the others' drafts", async () => {
	const epk = await f.publish(DJ);
	const opened = { rkey: epk.rkey, cid: epk.cid };
	await f.t.epks.drafts.save(await f.t.viewer(CODJ), f.team, { ...opened, values: values({ headline: 'CODJ' }) });
	await f.t.epks.drafts.save(await f.t.viewer(DJ), f.team, { ...opened, values: values({ headline: 'Mine' }) });

	const { editor } = await open(DJ, epk.rkey, '?edit');

	expect(editor).toMatchObject({ draft: { status: 'current' }, values: { headline: 'Mine' } });
	expect(editor?.others).toMatchObject([{ author: { did: CODJ } }]);
});

it("names a new press kit by its draft's name until it's published", async () => {
	const draft = await f.t.epks.drafts.save(await f.t.viewer(DJ), f.team, { values: values({ title: 'Festivals' }) });

	expect((await open(DJ, draft!.rkey, '?edit')).editor).toMatchObject({
		epk: null,
		title: 'Festivals',
		values: { cid: '' },
		waiting: 0
	});
});

it('calls it a new press kit when its draft has no name of its own and the press kit was deleted', async () => {
	const epk = await f.publish(DJ);
	await f.t.epks.drafts.save(await f.t.viewer(DJ), f.team, {
		rkey: epk.rkey,
		cid: epk.cid,
		values: values({ headline: 'Changed' })
	});
	await f.t.epks.remove(await f.t.viewer(CODJ), f.kit(epk));

	expect((await open(DJ, epk.rkey, '?edit')).editor).toMatchObject({ epk: null, title: 'New press kit' });
});

it('saves the form as a draft and opens the editor on it', async () => {
	const epk = await f.publish(DJ);

	await expect(submit('save', DJ, epk.rkey, kitForm(epk, { headline: 'Warehouse techno' }))).rejects.toMatchObject({
		status: 303,
		location: editing(epk.rkey, '&notice=saved')
	});
	expect((await open(DJ, epk.rkey, '?edit')).editor).toMatchObject({
		draft: { status: 'current' },
		values: { headline: 'Warehouse techno' }
	});
});

it('says nothing changed when the form matches the published press kit, for saving and publishing', async () => {
	const first = await f.publish(DJ);
	await expect(submit('publish', DJ, first.rkey, kitForm(first))).rejects.toMatchObject({ status: 303 });
	const [epk] = await f.t.epks.forTeam(f.team);

	await expect(submit('save', DJ, epk.rkey, kitForm(epk))).rejects.toMatchObject({
		status: 303,
		location: editing(epk.rkey, '&notice=unchanged')
	});
	await expect(submit('publish', DJ, epk.rkey, kitForm(epk))).rejects.toMatchObject({
		status: 303,
		location: editing(epk.rkey, '&notice=unchanged')
	});
});

it('gives the form back with what was wrong, for saving and publishing', async () => {
	const epk = await f.publish(DJ);
	const form = kitForm(epk, { title: '', headline: 'Warehouse techno' });
	const error = 'Give the press kit a name, like “Clubs” or “Festivals”';

	for (const action of ['save', 'publish'] as const)
		expect(await submit(action, DJ, epk.rkey, form)).toMatchObject({
			status: 400,
			data: { error, values: { headline: 'Warehouse techno' } }
		});
});

it('publishes the form and opens the press kit with a notice', async () => {
	const epk = await f.publish(DJ);

	await expect(submit('publish', DJ, epk.rkey, kitForm(epk, { headline: 'Warehouse techno' }))).rejects.toMatchObject({
		status: 303,
		location: editing(epk.rkey, '&notice=published')
	});
	expect(await headline(epk.rkey)).toBe('Warehouse techno');
});

it('shows the fields someone else published since the draft changed them, and publishes nothing', async () => {
	const epk = await conflicting(await f.publish(DJ));

	expect(await submit('publish', DJ, epk.rkey, kitForm(epk, { headline: "DJ's headline" }))).toEqual({
		conflicts: [
			{
				field: 'headline',
				label: 'Headline',
				published: "CODJ's headline",
				previous: 'Rolling techno for late rooms',
				draft: "DJ's headline"
			}
		]
	});
	expect(await headline(epk.rkey)).toBe("CODJ's headline");
});

it("publishes over a conflict with the draft's value once the viewer picks it", async () => {
	const epk = await conflicting(await f.publish(DJ));

	await expect(
		submit('resolve', DJ, epk.rkey, { conflict: ['headline', 'bogus'], overwrite: 'headline' })
	).rejects.toMatchObject({ status: 303, location: editing(epk.rkey, '&notice=published') });
	expect(await headline(epk.rkey)).toBe("DJ's headline");
});

it('shows the conflicts again when the viewer resolves none of them, and says when there is no draft', async () => {
	const epk = await conflicting(await f.publish(DJ));

	expect(await submit('resolve', DJ, epk.rkey)).toMatchObject({
		conflicts: [{ field: 'headline', published: "CODJ's headline" }]
	});
	expect(await submit('resolve', CODJ, epk.rkey)).toMatchObject({
		status: 404,
		data: { error: 'That draft does not exist' }
	});
});

it('discards a draft of a published press kit and opens the published one', async () => {
	const epk = await f.publish(DJ);
	await expect(submit('save', DJ, epk.rkey, kitForm(epk, { headline: 'Warehouse techno' }))).rejects.toMatchObject({
		status: 303
	});

	await expect(submit('discard', DJ, epk.rkey)).rejects.toMatchObject({
		status: 303,
		location: editing(epk.rkey, '&notice=discarded')
	});
	expect((await open(DJ, epk.rkey, '?edit')).editor).toMatchObject({
		draft: null,
		values: { headline: 'Rolling techno for late rooms' }
	});
});

it('discards the draft of a new press kit and goes back to the list', async () => {
	const draft = await f.t.epks.drafts.save(await f.t.viewer(DJ), f.team, { values: values() });

	await expect(submit('discard', DJ, draft!.rkey)).rejects.toMatchObject({
		status: 303,
		location: '/dashboard/press-kits'
	});
	expect((await f.t.epks.dashboard(f.team)).drafts).toEqual([]);
});

it('asks the viewer to sign in again when their PDS session to delete the draft with is gone', async () => {
	const draft = await f.t.epks.drafts.save(await f.t.viewer(DJ), f.team, { values: values() });
	f.t.capable.delete(DJ);

	expect(await submit('discard', DJ, draft!.rkey)).toMatchObject({
		status: 401,
		data: { error: 'Sign in again to change your drafts', reauth: true }
	});
});

it('deletes a press kit and goes back to the list, and refuses anyone who manages none of it', async () => {
	const epk = await f.publish(DJ);

	await expect(submit('delete', STRANGER, epk.rkey)).rejects.toMatchObject({ status: 403 });
	await expect(submit('delete', CODJ, epk.rkey)).rejects.toMatchObject({
		status: 303,
		location: '/dashboard/press-kits?deleted=1'
	});
	expect(await f.t.epks.get(f.team, epk.rkey)).toBeNull();
});

it('says why when the press kit could not be deleted, and keeps it', async () => {
	const epk = await f.publish(DJ);
	vi.spyOn(f.t.epks, 'remove').mockRejectedValue(new ForbiddenError('Only their team can do that'));

	expect(await submit('delete', CODJ, epk.rkey)).toMatchObject({
		status: 403,
		data: { error: 'Only their team can do that' }
	});
	expect(await f.t.epks.get(f.team, epk.rkey)).not.toBeNull();
});
