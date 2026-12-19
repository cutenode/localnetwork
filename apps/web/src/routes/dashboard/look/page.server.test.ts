import { afterEach, beforeEach, expect, it } from 'vitest';
import { COLLECTION } from '#lib/nsid.ts';
import { createTestServices, ROOT } from '#lib/server/testing/core.ts';
import { callRoute, loadRoute } from '#lib/testing/route-event.ts';
import type { PageServerData } from './$types';
import { actions, load } from './+page.server.ts';

const DJ = 'did:plc:dj';

/** Someone signed in whose session has run out. */
const LAPSED = 'did:plc:lapsed';

const PATH = '/dashboard/look';

const NIGHT_SHIFT = `--name: "Night Shift";
--font: dela-gothic-one;
--corners: soft;
--default: dark;

@dark {
  --background: #14061f;
  --text: #f5f7fb;
  --accent: #f0509a;
  --on-accent: #0a0a0f;
}
`;

let t: Awaited<ReturnType<typeof createTestServices>>;

beforeEach(async () => {
	t = await createTestServices({ capable: [DJ] });
});

afterEach(async () => {
	await t.audit.idle();
	await t.db.destroy();
});

const app = () => ({ ...t, rootDid: ROOT, geocoder: { enabled: false } });

const on = { themeEditor: true };

const profiled = async () =>
	t.profiles.save(await t.viewer(DJ), {
		basics: { name: 'Neon', bio: '' },
		performer: { genres: ['techno', 'electro'] },
		avatar: 'remove',
		swap: null
	});

const loaded = async (did = DJ) =>
	loadRoute<PageServerData>(load, { app: app(), viewer: await t.viewer(did), url: PATH, flags: on });

const editor = async () => {
	const opened = (await loaded()).editor;

	if (opened === null || opened === 'reauth') throw new Error(`no editor: ${opened}`);

	return opened;
};

const publish = async (form: Record<string, string>) =>
	callRoute(actions.publish, { app: app(), viewer: await t.viewer(DJ), url: `${PATH}?/publish`, form, flags: on });

const themes = () => t.net.listed(DJ, COLLECTION.theme);

/** The profile as the fake PDS holds it now. */
const profileRecord = async () => t.net.listed(DJ, COLLECTION.profile)[0]?.record;

it('is not there while themeEditor is off', async () => {
	await expect(loadRoute(load, { app: app(), viewer: await t.viewer(DJ), url: PATH })).rejects.toMatchObject({
		status: 404
	});
	await expect(
		callRoute(actions.publish, { app: app(), viewer: await t.viewer(DJ), url: `${PATH}?/publish`, form: {} })
	).rejects.toMatchObject({ status: 404 });
});

it('asks someone without a profile to set one up, and someone whose session ran out to sign in again', async () => {
	expect((await loaded()).editor).toBeNull();
	expect((await loaded(LAPSED)).editor).toBe('reauth');
});

it('opens on the site’s look, with the owner’s name and genres for the preview', async () => {
	await profiled();

	const data = await loaded();

	expect(data.editor).toMatchObject({ saved: [], current: null, profileCid: expect.any(String) });
	expect(data.owner).toMatchObject({ name: 'Neon', genres: ['techno', 'electro'] });
});

it('publishes a look and points the profile at it, then opens on it', async () => {
	await profiled();
	const { profileCid } = await editor();

	expect(await publish({ code: NIGHT_SHIFT, rkey: '', swap: profileCid })).toEqual({
		success: 'Published. Your pages use this look now.'
	});

	const [written] = themes();
	expect(written.record).toMatchObject({
		name: 'Night Shift',
		defaultScheme: 'dark',
		displayFont: 'dela-gothic-one',
		dark: { background: '#14061f' }
	});
	expect((await profileRecord())?.theme).toEqual({
		uri: `at://${DJ}/${COLLECTION.theme}/${written.rkey}`,
		cid: written.cid
	});
	// The rest of the profile stays as it was.
	expect(await profileRecord()).toMatchObject({
		basics: { name: 'Neon' },
		performer: { genres: ['techno', 'electro'] }
	});

	const reopened = await editor();
	expect(reopened.current).toBe(written.rkey);
	expect(reopened.saved).toEqual([{ rkey: written.rkey, look: expect.objectContaining({ name: 'Night Shift' }) }]);
});

it('replaces the look it was opened on, keeping when it was made, and a later profile save keeps the look', async () => {
	await profiled();
	await publish({ code: NIGHT_SHIFT, rkey: '', swap: (await editor()).profileCid });
	const [first] = themes();
	const { profileCid } = await editor();

	await publish({ code: NIGHT_SHIFT.replace('#f0509a', '#ff8a00'), rkey: first.rkey, swap: profileCid });

	const after = themes();
	expect(after).toHaveLength(1);
	expect(after[0].record).toMatchObject({ createdAt: first.record?.createdAt, dark: { accent: '#ff8a00' } });

	await t.profiles.save(await t.viewer(DJ), {
		basics: { name: 'Neon Tide', bio: '' },
		avatar: 'remove',
		swap: (await t.profiles.get(DJ))?.cid ?? null
	});
	expect((await profileRecord())?.theme).toEqual({
		uri: `at://${DJ}/${COLLECTION.theme}/${first.rkey}`,
		cid: after[0].cid
	});
});

it('refuses a look with a pair too faint, code with an error, or a profile that changed, and writes nothing', async () => {
	await profiled();
	const { profileCid } = await editor();

	const faint = await publish({
		code: '--default: light;\n--background: #ffffff;\n--text: #bbbbbb;',
		rkey: '',
		swap: profileCid
	});

	expect(faint).toMatchObject({
		status: 400,
		data: { error: expect.stringContaining('Text on background is 1.9:1 and needs 4.5:1') }
	});

	const wrong = await publish({ code: `${NIGHT_SHIFT}--corners: wobbly;`, rkey: '', swap: profileCid });
	expect(wrong).toMatchObject({
		status: 400,
		data: { error: expect.stringContaining('corners are square, soft or round') }
	});

	const stale = await publish({ code: NIGHT_SHIFT, rkey: '', swap: 'bafyreistale' });
	expect(stale).toMatchObject({ status: 409, data: { error: expect.stringContaining('Your profile changed') } });

	const missing = await publish({ code: NIGHT_SHIFT, rkey: '3kgone', swap: profileCid });
	expect(missing).toMatchObject({ status: 409 });

	expect(themes()).toEqual([]);
	expect((await profileRecord())?.theme).toBeUndefined();
});
