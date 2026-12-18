import { afterEach, beforeEach, expect, it } from 'vitest';
import { createTestServices } from '#lib/server/testing/core.ts';
import { flagsOff } from '#lib/testing/flags.ts';
import { loadRoute } from '#lib/testing/route-event.ts';
import type { LayoutServerData } from './$types';
import { load } from './+layout.server.ts';
import { ADDRESS } from '#lib/places.ts';

const ADMIN = 'did:plc:admin';

const DJ = 'did:plc:dj';

let t: Awaited<ReturnType<typeof createTestServices>>;

beforeEach(async () => {
	t = await createTestServices({ admins: [ADMIN], capable: [DJ] });
});

afterEach(async () => {
	await t.audit.idle();
	await t.db.destroy();
});

/**
 * Calls the layout's load at `url` for a session whose grant now lacks scopes the app asks for, which the server hook
 * gives no viewer.
 */
/** The site with no userinput.app space, so reports go to GitHub. */
const site = () => ({ ...t, bugReports: { enabled: false } });

const loadNeedingReauth = (url: string) =>
	loadRoute<LayoutServerData>(load, { app: site(), sessionToken: 'session-token', reauth: true, url });

it('gives someone signed out no viewer and no requests to review', async () => {
	expect(await loadRoute<LayoutServerData>(load, { app: site(), url: '/' })).toEqual({
		viewer: null,
		pendingRequests: 0,
		flags: flagsOff,
		reportsToUserinput: false
	});
});

it('counts the pending requests for staff only', async () => {
	await t.profiles.save(await t.viewer(DJ), {
		basics: { name: 'Night Shift', location: { $type: ADDRESS, locality: 'Leeds', country: 'GB' } },
		performer: { genres: ['house'] },
		avatar: 'keep',
		swap: null
	});
	const profile = (await t.profiles.get(DJ))!;
	await t.requests.submit({
		actor: await t.viewer(DJ),
		kind: 'list',
		listing: { subject: profile.uri, cid: profile.cid }
	});

	const admin = await t.viewer(ADMIN);
	const dj = await t.viewer(DJ);

	expect(await loadRoute<LayoutServerData>(load, { app: site(), viewer: admin, url: '/' })).toEqual({
		viewer: admin,
		pendingRequests: 1,
		flags: flagsOff,
		reportsToUserinput: false
	});
	expect(await loadRoute<LayoutServerData>(load, { app: site(), viewer: dj, url: '/' })).toEqual({
		viewer: dj,
		pendingRequests: 0,
		flags: flagsOff,
		reportsToUserinput: false
	});
});

it('sends a session that has to sign in again to the login page, back to where it was', async () => {
	await expect(loadNeedingReauth('/dashboard/planner?tab=shows')).rejects.toMatchObject({
		status: 303,
		location: '/login?next=%2Fdashboard%2Fplanner%3Ftab%3Dshows'
	});
});

it('lets a session that has to sign in again load the login page itself', async () => {
	expect(await loadNeedingReauth('/login')).toEqual({
		viewer: null,
		pendingRequests: 0,
		flags: flagsOff,
		reportsToUserinput: false
	});
});

it('hands pages the flags the server hook worked out', async () => {
	const data = await loadRoute<LayoutServerData>(load, { app: site(), url: '/', flags: { parityCanary: true } });

	expect(data.flags).toEqual({ ...flagsOff, parityCanary: true });
});

it('says reports go to userinput.app only when the site has a space and the flag is on for the viewer', async () => {
	const viewer = await t.viewer(DJ);

	const reports = (enabled: boolean, userinputReports: boolean) =>
		loadRoute<LayoutServerData>(load, {
			app: { ...t, bugReports: { enabled } },
			viewer,
			url: '/',
			flags: { userinputReports }
		}).then((data) => data.reportsToUserinput);

	expect(await reports(true, true)).toBe(true);
	expect(await reports(true, false)).toBe(false);
	expect(await reports(false, true)).toBe(false);
});
