import { afterEach, beforeEach, expect, it } from 'vitest';
import { createTestServices, ROOT } from '#lib/server/testing/core.ts';
import { callRoute, loadRoute } from '#lib/testing/route-event.ts';
import type { PageServerData } from './$types';
import { actions, load } from './+page.server.ts';

const DJ = 'did:plc:dj';

/** Someone with a profile but no DJ section on it. */
const FAN = 'did:plc:fan';

const PATH = '/dashboard/profile/booking';

let t: Awaited<ReturnType<typeof createTestServices>>;

beforeEach(async () => {
	t = await createTestServices({ capable: [DJ, FAN] });
});

afterEach(async () => {
	await t.audit.idle();
	await t.db.destroy();
});

const app = () => ({ ...t, rootDid: ROOT, geocoder: { enabled: false } });

/** Saves a profile for `did`, with the DJ section and its one fee level when `performer` is set. */
const profiled = async (did: string, performer: boolean) =>
	t.profiles.save(await t.viewer(did), {
		basics: { name: 'Neon', bio: '' },
		...(performer && { performer: { genres: ['techno'], fees: [{ tier: 'established', label: 'Club nights' }] } }),
		avatar: 'remove',
		swap: null
	});

const loaded = async (did: string) =>
	loadRoute<PageServerData>(load, { app: app(), viewer: await t.viewer(did), url: PATH });

it('sends someone signed out to sign in', async () => {
	await expect(callRoute(load, { app: app(), url: PATH })).rejects.toMatchObject({
		status: 303,
		location: `/login?next=${encodeURIComponent(PATH)}`
	});
});

it('sends someone without a profile, or without its DJ section, back to the profile form', async () => {
	await profiled(FAN, false);

	for (const did of [DJ, FAN])
		await expect(loaded(did)).rejects.toMatchObject({ status: 303, location: '/dashboard/profile' });
});

it("saves a DJ's booking details against their fee levels, and shows them back", async () => {
	await profiled(DJ, true);

	expect((await loaded(DJ)).panel).toMatchObject({
		editable: true,
		details: {},
		fees: [{ tier: 'established', label: 'Club nights', currency: '', min: '', max: '' }]
	});

	expect(
		await callRoute(actions.save, {
			app: app(),
			viewer: await t.viewer(DJ),
			url: `${PATH}?/save`,
			form: { bookingEmail: 'book@neon.test', feeCurrency: 'EUR', feeMin: '800', feeMax: '1200' }
		})
	).toEqual({ success: 'Booking details saved' });

	expect((await loaded(DJ)).panel).toMatchObject({
		details: { bookingEmail: 'book@neon.test' },
		fees: [{ label: 'Club nights', currency: 'EUR', min: '800', max: '1200' }]
	});
});

it('refuses to save for someone without the DJ section on their profile', async () => {
	await expect(
		callRoute(actions.save, {
			app: app(),
			viewer: await t.viewer(DJ),
			url: `${PATH}?/save`,
			form: { bookingEmail: 'book@neon.test' }
		})
	).rejects.toThrow('Turn on the performer section of your profile first');
});
