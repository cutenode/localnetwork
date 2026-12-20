import { XRPCError } from '@atproto/api';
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

const remove = async (swap: string) =>
	callRoute(actions.remove, {
		app: app(),
		viewer: await t.viewer(DJ),
		url: `${PATH}?/remove`,
		form: { swap },
		flags: on
	});

/** The profile as the fake PDS holds it now. */
const profileRecord = () => t.net.listed(DJ, COLLECTION.profile)[0]?.record;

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

it('refuses to publish before there’s a profile to put the look on', async () => {
	expect(await publish({ code: NIGHT_SHIFT, swap: 'bafyreinone' })).toMatchObject({
		status: 409,
		data: { error: 'Set up your profile first, then give it a look.' }
	});
	expect(profileRecord()).toBeUndefined();
});

it('opens on the site’s look when the profile doesn’t fit its lexicon, since anyone can write one', async () => {
	await t.net.client(DJ).putRecord({
		collection: COLLECTION.profile,
		rkey: 'self',
		record: { $type: COLLECTION.profile, basics: { name: 42 }, theme: { name: 'Odd', defaultScheme: 'dark' } }
	});

	// Taking the look off wouldn't make it fit, so the editor says the record needs fixing first.
	expect(await editor()).toMatchObject({ current: null, misfit: 'record' });
});

it('lets a look that doesn’t fit be replaced or removed, when the rest of the profile fits', async () => {
	await profiled();
	const value = profileRecord();
	await t.net.client(DJ).putRecord({
		collection: COLLECTION.profile,
		rkey: 'self',
		record: { ...value, theme: { name: 'Odd', defaultScheme: 'dark', dark: { background: 'not a color' } } }
	});

	const opened = await editor();
	expect(opened).toMatchObject({ current: null, misfit: 'look' });

	expect(await remove(opened.profileCid)).toEqual({ success: 'Removed. Your profile is back to the site’s look.' });
	expect(profileRecord()).not.toHaveProperty('theme');
	expect(await editor()).toMatchObject({ misfit: null });
});

it('passes on a write the PDS fails for any other reason', async () => {
	await profiled();
	const { profileCid } = await editor();

	t.net.failWrites(DJ, 1, new XRPCError(500, 'InternalServerError', 'PDS down'));

	await expect(publish({ code: NIGHT_SHIFT, swap: profileCid })).rejects.toThrow('PDS down');
	expect(profileRecord()?.theme).toBeUndefined();
});

it('opens on the site’s look, with the owner’s name and genres for the preview', async () => {
	await profiled();

	const data = await loaded();

	expect(data.editor).toEqual({ current: null, profileCid: expect.any(String), misfit: null });
	expect(data.owner).toMatchObject({ name: 'Neon', genres: ['techno', 'electro'] });
});

it('publishes a look as the profile’s theme, then opens on it', async () => {
	await profiled();
	const { profileCid } = await editor();

	expect(await publish({ code: NIGHT_SHIFT, swap: profileCid })).toEqual({
		success: 'Published to your profile. Your pages show it once they support looks.'
	});

	expect(profileRecord()).toMatchObject({
		theme: {
			name: 'Night Shift',
			defaultScheme: 'dark',
			displayFont: 'dela-gothic-one',
			corners: 'soft',
			dark: { background: { r: 0x14, g: 0x06, b: 0x1f } }
		},
		// The rest of the profile stays as it was.
		basics: { name: 'Neon' },
		performer: { genres: ['techno', 'electro'] }
	});
	expect(profileRecord()?.theme).not.toHaveProperty('light');

	expect((await editor()).current).toMatchObject({ name: 'Night Shift', dark: { background: '#14061f' } });
});

it('replaces the look, keeping what it was copied from, and a later profile save keeps the look', async () => {
	await profiled();
	const [stored] = t.net.listed(DJ, COLLECTION.profile);
	const basedOn = { uri: 'at://did:plc:other/computer.localnetwork.profile/self', cid: stored.cid };

	await t.net.client(DJ).putRecord({
		collection: COLLECTION.profile,
		rkey: 'self',
		record: { ...stored.record, theme: { name: 'Copied', basedOn } }
	});

	await publish({ code: NIGHT_SHIFT.replace('#f0509a', '#ff8a00'), swap: (await editor()).profileCid });

	const theme = profileRecord()?.theme;
	expect(theme).toMatchObject({ name: 'Night Shift', dark: { accent: { r: 0xff, g: 0x8a, b: 0x00 } }, basedOn });

	await t.profiles.save(await t.viewer(DJ), {
		basics: { name: 'Neon Tide', bio: '' },
		avatar: 'remove',
		swap: (await t.profiles.get(DJ))?.cid ?? null
	});
	expect(profileRecord()).toMatchObject({ basics: { name: 'Neon Tide' }, theme });
});

it('refuses a look with a pair too faint, code with an error, or a profile that changed, and writes nothing', async () => {
	await profiled();
	const { profileCid } = await editor();

	const faint = await publish({
		code: '--default: light;\n--background: #ffffff;\n--text: #bbbbbb;',
		swap: profileCid
	});

	expect(faint).toMatchObject({
		status: 400,
		data: { error: expect.stringContaining('Text on background is 1.9:1 and needs 4.5:1') }
	});

	const wrong = await publish({ code: `${NIGHT_SHIFT}--corners: wobbly;`, swap: profileCid });
	expect(wrong).toMatchObject({
		status: 400,
		data: { error: expect.stringContaining('corners are square, soft or round') }
	});

	const stale = await publish({ code: NIGHT_SHIFT, swap: 'bafyreistale' });
	expect(stale).toMatchObject({
		status: 409,
		// A reload loses the code, so the message says to take it along.
		data: {
			error: expect.stringContaining('Copy your code, reload'),
			values: { code: expect.stringContaining('--name: "Night Shift"') }
		}
	});

	// The profile changes between the editor's read and its write.
	t.net.failWrites(DJ, 1, new XRPCError(400, 'InvalidSwap'));
	const raced = await publish({ code: NIGHT_SHIFT, swap: profileCid });
	expect(raced).toMatchObject({ status: 409, data: { error: expect.stringContaining('Your profile changed') } });

	expect(profileRecord()?.theme).toBeUndefined();
});

it('removes the look, back to the site’s, and keeps the rest of the profile', async () => {
	await profiled();
	await publish({ code: NIGHT_SHIFT, swap: (await editor()).profileCid });

	expect(await remove((await editor()).profileCid)).toEqual({
		success: 'Removed. Your profile is back to the site’s look.'
	});

	expect(profileRecord()).not.toHaveProperty('theme');
	expect(profileRecord()).toMatchObject({ basics: { name: 'Neon' } });
	expect((await editor()).current).toBeNull();

	// The profile record changed twice more, so the account's activity says so like any other profile save.
	await t.audit.idle();
	const saves = await t.audit.list({ action: 'profile.save' });
	expect(saves.map(({ actorDid, summary }) => `${actorDid} ${summary}`)).toEqual([
		`${DJ} Took the look off their profile`,
		`${DJ} Published a look on their profile`,
		`${DJ} Set up their profile`
	]);
});

it('refuses to remove the look from a profile that changed, or without the flag', async () => {
	await profiled();
	await publish({ code: NIGHT_SHIFT, swap: (await editor()).profileCid });

	expect(await remove('bafyreistale')).toMatchObject({
		status: 409,
		data: { error: 'Your profile changed since you opened this. Reload, then remove the look again.' }
	});
	expect(profileRecord()).toHaveProperty('theme');

	await expect(
		callRoute(actions.remove, { app: app(), viewer: await t.viewer(DJ), url: `${PATH}?/remove`, form: {} })
	).rejects.toMatchObject({ status: 404 });
});
