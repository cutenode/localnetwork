import { isRedirect } from '@sveltejs/kit';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseJson } from '#lib/server/db/index.ts';
import { createTestServices } from '#lib/server/testing/core.ts';
import { listedDj } from '#lib/server/testing/performers.ts';
import { inquiryDefaults } from '#lib/shows.ts';
import { callRoute, loadRoute } from '#lib/testing/route-event.ts';
import type { Viewer } from '#lib/types.ts';
import { actions, load } from './+page.server.ts';
import type { PageServerData } from './$types';
import { ADDRESS } from '#lib/places.ts';

const ADMIN = 'did:plc:admin';

const DJ = 'did:plc:dj';

const PROMOTER = 'did:plc:promoter';

const STRANGER = 'did:plc:stranger';

/** An account whose PDS can't write to spaces. */
const NO_SPACES = 'did:plc:nospaces';

let t: Awaited<ReturnType<typeof createTestServices>>;

/** DJ, listed in Find DJs as Neon Tide. */
let dj: string;

beforeEach(async () => {
	t = await createTestServices({ admins: [ADMIN], capable: [ADMIN, DJ, PROMOTER, STRANGER] });
	dj = await listedDj(t, ADMIN, DJ, { name: 'Neon Tide' });
	await t.turnOn(PROMOTER, 'promoter');
	await t.turnOn(ADMIN, 'promoter');
});

afterEach(async () => {
	await t.audit.idle();
	await t.db.destroy();
});

const to = (uri: string) => `performer=${encodeURIComponent(uri)}`;

/** The inquiry form's load for `did` at `query` to the performer `uri`, with their viewer changed by `as`. */
const loaded = async (did: string, query: string, as: Partial<Viewer> = {}, uri = dj) =>
	loadRoute<PageServerData>(load, {
		app: { ...t, geocoder: { enabled: false } },
		viewer: { ...(await t.viewer(did)), ...as },
		url: `/dashboard/bookings/new?${to(uri)}&${query}`
	});

/** What the inquiry form opens with: its values, and the planner show they came from. */
async function opened(did: string, query: string, as: Partial<Viewer> = {}) {
	const data = await loaded(did, query, as);

	return { values: data.values, show: data.show };
}

it('fills the inquiry in from the planner show it was opened from', async () => {
	const promoter = await t.viewer(PROMOTER);

	const rkey = await t.planner.saveShow(promoter, {
		details: {
			title: 'Rooftop Rave',
			date: '2026-12-12T23:30:00.000Z',
			venue: 'The Lot',
			capacity: 300,
			genres: ['techno']
		},
		lineup: [{ performer: dj, status: 'considering' }]
	});

	expect(await opened(PROMOTER, `show=${rkey}`)).toEqual({
		values: {
			...inquiryDefaults,
			title: 'Rooftop Rave',
			date: '2026-12-12',
			time: '23:30',
			venue: 'The Lot',
			capacity: '300',
			genres: 'techno'
		},
		show: { rkey, title: 'Rooftop Rave' }
	});
});

it("opens with the matcher's date, or empty, when there's no planner show to read", async () => {
	expect(await opened(PROMOTER, 'date=2026-12-12')).toEqual({
		values: { ...inquiryDefaults, date: '2026-12-12' },
		show: null
	});
	expect(await opened(PROMOTER, 'show=missing')).toEqual({ values: inquiryDefaults, show: null });
	// An account without spaces has no planner, so the form opens as if there were none.
	expect(await opened(NO_SPACES, 'show=missing')).toEqual({ values: inquiryDefaults, show: null });
	// A planner that can't be read leaves the form empty rather than failing the page.
	expect(await opened(NO_SPACES, 'show=missing', { spacesCapable: true })).toEqual({
		values: inquiryDefaults,
		show: null
	});
});

it('opens with who the DJ is and what they ask for beside the budget', async () => {
	const priced = await listedDj(t, ADMIN, STRANGER, {
		name: 'Priced',
		performer: {
			genres: ['techno'],
			fees: [{ tier: 'established' }],
			setTypes: ['peak', 'closing'],
			setLength: { minMinutes: 90, maxMinutes: 240 }
		}
	});

	const data = await loaded(PROMOTER, '', {}, priced);

	expect(data.to).toEqual({
		uri: priced,
		name: 'Priced',
		avatarUrl: null,
		place: 'Berlin, DE',
		href: `/@${STRANGER}`
	});
	expect(data.values.currency).toBe(inquiryDefaults.currency);
	expect(data.asks).toEqual(['Fee: Established.', 'Slots: Peak time, Closing.', 'Set length: 90–240 minutes.']);
	// Neon Tide asks for nothing, so nothing shows beside the budget.
	expect((await loaded(PROMOTER, '')).asks).toEqual([]);
});

it("won't open an inquiry that names no DJ, and sends the DJ back to their page", async () => {
	await expect(loaded(PROMOTER, '', {}, 'at://nothing')).rejects.toMatchObject({ status: 404 });
	await expect(
		callRoute(load, { app: t, viewer: await t.viewer(PROMOTER), url: '/dashboard/bookings/new' })
	).rejects.toMatchObject({ status: 404 });
	await expect(loaded(DJ, '')).rejects.toMatchObject({ status: 303, location: `/@${DJ}` });
});

/** Sends the inquiry form to the performer `uri` as `did`, the way the browser posts it, back to the URL it opened at. */
const inquire = async (did: string, form: Record<string, string>, uri = dj, query = '') =>
	callRoute(actions.default, {
		app: t,
		viewer: await t.viewer(did),
		url: `/dashboard/bookings/new?${to(uri)}${query}`,
		form
	});

/** Where `running` redirects to, as SvelteKit throws it, or null when it doesn't redirect. */
async function redirectOf(running: Promise<unknown>) {
	try {
		await running;
	} catch (thrown) {
		if (isRedirect(thrown)) return thrown;
		throw thrown;
	}

	return null;
}

it('starts a booking thread from the inquiry and opens it', async () => {
	const redirect = await redirectOf(
		inquire(PROMOTER, { title: 'Rooftop Rave', date: '2026-12-12', message: 'Are you free?' })
	);

	const [thread] = await t.bookings.threadsFor(PROMOTER);

	expect(thread).toMatchObject({ title: 'Rooftop Rave', performer: { uri: dj, name: 'Neon Tide' } });
	expect(redirect).toMatchObject({ status: 303, location: `/dashboard/bookings/${thread.skey}` });
});

/** The planner show each inquiry sent names, as the booking space holds it. */
const plannerShows = async () =>
	(await t.db.selectFrom('bookingEvent').select('record').where('kind', '=', 'inquiry').execute()).map(
		(row) => parseJson<{ plannerShow?: string }>(row.record, {}).plannerShow
	);

it('names the planner show an inquiry started from, which the thread links back to for the promoter', async () => {
	const promoter = await t.viewer(PROMOTER);

	const rkey = await t.planner.saveShow(promoter, {
		details: { title: 'Rooftop Rave' },
		lineup: [{ performer: dj, status: 'considering' }]
	});

	await redirectOf(inquire(PROMOTER, { title: 'Rooftop Rave', message: 'Are you free?' }, dj, `&show=${rkey}`));

	const [thread] = await t.bookings.threadsFor(PROMOTER);

	expect(await plannerShows()).toEqual([
		`at:space/${PROMOTER}/computer.localnetwork.space.planner/self/${PROMOTER}/computer.localnetwork.planner.show/${rkey}`
	]);
	expect((await t.bookings.thread(promoter, thread.space)).links.plannerShow).toBe(rkey);
});

it("names no planner show for one that isn't the sender's, whatever the form says", async () => {
	const theirs = await t.planner.saveShow(await t.viewer(ADMIN), { details: { title: 'Not yours' }, lineup: [] });
	const forged = `at:space/${ADMIN}/computer.localnetwork.space.planner/self/${ADMIN}/computer.localnetwork.planner.show/${theirs}`;

	for (const query of [`&show=${theirs}`, '&show=junk', ''])
		await redirectOf(
			inquire(PROMOTER, { title: 'Rooftop Rave', message: 'Are you free?', plannerShow: forged }, dj, query)
		);

	expect(await plannerShows()).toEqual([undefined, undefined, undefined]);
});

it("shows someone who doesn't promote how to turn it on, and sends nothing they post", async () => {
	expect(await loaded(STRANGER, '')).toMatchObject({ promoting: false, show: null });
	expect(await loaded(PROMOTER, '')).toMatchObject({ promoting: true });

	expect(await inquire(STRANGER, { title: 'Rooftop Rave', message: 'Are you free?' })).toMatchObject({
		status: 403,
		data: { error: 'Only promoters send inquiries. Turn on I put on shows in your profile first.' }
	});
	expect(await t.bookings.threadsFor(STRANGER)).toEqual([]);
});

it('keeps what was typed when the inquiry is refused', async () => {
	const result = await inquire(PROMOTER, { title: '', message: 'Are you free?' });

	expect(result).toMatchObject({
		status: 400,
		data: { error: 'Give the show a name', values: { title: '', message: 'Are you free?' } }
	});
	expect(await t.bookings.threadsFor(PROMOTER)).toEqual([]);
});

it('refuses an inquiry that names no performer', async () => {
	for (const url of ['/dashboard/bookings/new', '/dashboard/bookings/new?performer=at%3A%2F%2Fnothing'])
		await expect(
			callRoute(actions.default, {
				app: t,
				viewer: await t.viewer(PROMOTER),
				url,
				form: { title: 'Rooftop Rave' }
			})
		).rejects.toMatchObject({ status: 404 });
});

describe('to a listed DJ', () => {
	const PROFILE = `at://${STRANGER}/computer.localnetwork.profile/self`;

	/**
	 * Saves STRANGER's profile as Mara, with an emerging fee when there's a performer section and Take inquiries as
	 * `takesInquiries`, and lists them.
	 */
	const listMara = async (performer = true, takesInquiries = true) => {
		await t.profiles.save(await t.viewer(STRANGER), {
			basics: { name: 'Mara', location: { $type: ADDRESS, locality: 'Leipzig', country: 'DE' } },
			performer: performer ? { fees: [{ tier: 'emerging' }] } : undefined,
			takesInquiries,
			avatar: 'keep',
			swap: (await t.profiles.get(STRANGER))?.cid ?? null
		});
		await t.djListings.list(await t.viewer(ADMIN), STRANGER);
	};

	const loadedDj = async (did: string, djDid = STRANGER) =>
		loadRoute<PageServerData>(load, {
			app: { ...t, geocoder: { enabled: false } },
			viewer: await t.viewer(did),
			url: `/dashboard/bookings/new?${to(`at://${djDid}/computer.localnetwork.profile/self`)}`
		});

	it('opens with who they are and what they ask, and starts a thread with them', async () => {
		await listMara();
		const data = await loadedDj(PROMOTER);

		expect(data.to).toEqual({
			uri: PROFILE,
			name: 'Mara',
			avatarUrl: null,
			place: 'Leipzig, DE',
			href: `/@${STRANGER}`
		});
		expect(data.asks).toEqual(['Fee: Emerging.']);

		const redirect = await redirectOf(inquire(PROMOTER, { title: 'Rooftop Rave', message: 'Are you free?' }, PROFILE));

		const [thread] = await t.bookings.threadsFor(STRANGER);
		expect(thread).toMatchObject({ title: 'Rooftop Rave', performer: { uri: PROFILE, name: 'Mara' } });
		expect(redirect).toMatchObject({ status: 303, location: `/dashboard/bookings/${thread.skey}` });
	});

	it('looks the account up only once the DJ is listed and takes inquiries', async () => {
		const looked: string[] = [];
		const accounts = { view: (did: string) => (looked.push(did), t.accounts.view(did)) };

		const open = async () =>
			loadRoute<PageServerData>(load, {
				app: { ...t, geocoder: { enabled: false }, accounts },
				viewer: await t.viewer(PROMOTER),
				url: `/dashboard/bookings/new?${to(PROFILE)}`
			});

		await expect(open()).rejects.toMatchObject({ status: 404 });
		await listMara(true, false);
		await expect(open()).rejects.toMatchObject({ status: 404 });
		expect(looked).toEqual([]);

		await listMara();
		expect((await open()).to.href).toBe(`/@${STRANGER}`);
		expect(looked).toEqual([STRANGER]);
	});

	it("won't open one to a DJ who isn't listed, and sends the DJ back to their profile", async () => {
		await expect(loadedDj(PROMOTER)).rejects.toMatchObject({
			status: 404,
			body: { message: 'Pick a DJ to contact first' }
		});
		await expect(loadedDj(PROMOTER, 'not-a-did')).rejects.toMatchObject({ status: 404 });

		await listMara(false);
		await expect(loadedDj(PROMOTER)).rejects.toMatchObject({ status: 404 });

		await listMara(true, false);
		await expect(loadedDj(PROMOTER)).rejects.toMatchObject({ status: 404 });

		await listMara();
		await expect(loadedDj(STRANGER)).rejects.toMatchObject({ status: 303, location: `/@${STRANGER}` });
	});

	it("names no place for a DJ who doesn't give one", async () => {
		await t.profiles.save(await t.viewer(STRANGER), {
			basics: { name: 'Mara' },
			performer: {},
			takesInquiries: true,
			avatar: 'keep',
			swap: null
		});
		await t.djListings.list(await t.viewer(ADMIN), STRANGER);

		expect((await loadedDj(PROMOTER)).to).toMatchObject({ name: 'Mara', place: null });
	});
});
