import { isRedirect } from '@sveltejs/kit';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ADMIN, DJ, NO_SPACES, pressKitServices, PROMOTER, STRANGER } from '#lib/server/testing/press-kits.ts';
import { parseJson } from '#lib/server/db/index.ts';
import { inquiryDefaults } from '#lib/shows.ts';
import { callRoute, loadRoute } from '#lib/testing/route-event.ts';
import type { Viewer } from '#lib/types.ts';
import { actions, load } from './+page.server.ts';
import type { PageServerData } from './$types';

let f: Awaited<ReturnType<typeof pressKitServices>>;

beforeEach(async () => {
	f = await pressKitServices();
	await f.t.turnOn(PROMOTER, 'promoter');
	await f.t.turnOn(ADMIN, 'promoter');
});

afterEach(async () => {
	await f.t.audit.idle();
	await f.t.db.destroy();
});

/** The inquiry form's load for `did` at `query` to `slug`, with their viewer changed by `as`. */
const loaded = async (did: string, query: string, as: Partial<Viewer> = {}, slug = f.project.slug) =>
	loadRoute<PageServerData>(load, {
		app: { ...f.t, geocoder: { enabled: false } },
		viewer: { ...(await f.t.viewer(did)), ...as },
		url: `/dashboard/bookings/new?project=${slug}&${query}`
	});

/** What the inquiry form opens with: its values, and the planner show they came from. */
async function opened(did: string, query: string, as: Partial<Viewer> = {}) {
	const data = await loaded(did, query, as);

	return { values: data.values, show: data.show };
}

it('fills the inquiry in from the planner show it was opened from', async () => {
	const promoter = await f.t.viewer(PROMOTER);

	const rkey = await f.t.planner.saveShow(promoter, {
		details: {
			title: 'Rooftop Rave',
			date: '2026-12-12T23:30:00.000Z',
			venue: 'The Lot',
			capacity: 300,
			genres: ['techno']
		},
		lineup: [{ project: f.project.uri, status: 'considering' }]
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

it("starts the budget in the currency of the project's first fee, with what the project asks for beside it", async () => {
	const priced = await f.t.projectAdmin.create({
		actor: await f.t.viewer(ADMIN),
		profile: {
			name: 'Priced',
			kind: 'solo',
			genres: ['techno'],
			location: { city: 'Berlin', country: 'DE' },
			fees: [{ tier: 'established', currency: 'EUR', minAmount: 600, maxAmount: 1500 }],
			setTypes: ['peak', 'closing'],
			setLength: { minMinutes: 90, maxMinutes: 240 }
		}
	});

	const data = await loaded(PROMOTER, '', {}, priced.slug);

	expect(data.values.currency).toBe('EUR');
	expect(data.asks).toEqual([
		'Fee: Established · €600–€1,500.',
		'Slots: Peak time, Closing.',
		'Set length: 90–240 minutes.'
	]);
	// The demo project asks for nothing, so nothing shows beside the budget.
	expect((await loaded(PROMOTER, '')).asks).toEqual([]);
});

it("won't open an inquiry to a project that's missing or not active, or to the viewer's own", async () => {
	const admin = await f.t.viewer(ADMIN);
	const hidden = await f.t.projectAdmin.create({ actor: admin, profile: { ...f.project.profile, name: 'Hidden Act' } });
	await f.t.projectAdmin.setStatus({ actor: admin, project: hidden, status: 'hidden' });

	await expect(loaded(PROMOTER, '', {}, 'nobody')).rejects.toMatchObject({
		status: 404,
		body: { message: 'Pick a project to contact first' }
	});
	await expect(loaded(PROMOTER, '', {}, hidden.slug)).rejects.toMatchObject({ status: 404 });
	await expect(
		callRoute(load, { app: f.t, viewer: await f.t.viewer(PROMOTER), url: '/dashboard/bookings/new' })
	).rejects.toMatchObject({ status: 404 });
	await expect(loaded(DJ, '')).rejects.toMatchObject({ status: 303, location: `/projects/${f.project.slug}` });
});

/** Sends the inquiry form to `slug` as `did`, the way the browser posts it, back to the URL it opened at. */
const inquire = async (did: string, form: Record<string, string>, slug = f.project.slug, query = '') =>
	callRoute(actions.default, {
		app: f.t,
		viewer: await f.t.viewer(did),
		url: `/dashboard/bookings/new?project=${slug}${query}`,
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

	const [thread] = await f.t.bookings.threadsFor(PROMOTER);

	expect(thread).toMatchObject({ title: 'Rooftop Rave', project: { name: 'Neon Tide' } });
	expect(redirect).toMatchObject({ status: 303, location: `/dashboard/bookings/${thread.skey}` });
});

/** The planner show each inquiry sent names, as the booking space holds it. */
const plannerShows = async () =>
	(await f.t.db.selectFrom('bookingEvent').select('record').where('kind', '=', 'inquiry').execute()).map(
		(row) => parseJson<{ plannerShow?: string }>(row.record, {}).plannerShow
	);

it('names the planner show an inquiry started from, which the thread links back to for the promoter', async () => {
	const promoter = await f.t.viewer(PROMOTER);

	const rkey = await f.t.planner.saveShow(promoter, {
		details: { title: 'Rooftop Rave' },
		lineup: [{ project: f.project.uri, status: 'considering' }]
	});

	await redirectOf(
		inquire(PROMOTER, { title: 'Rooftop Rave', message: 'Are you free?' }, f.project.slug, `&show=${rkey}`)
	);

	const [thread] = await f.t.bookings.threadsFor(PROMOTER);

	expect(await plannerShows()).toEqual([
		`at:space/${PROMOTER}/computer.localnetwork.space.planner/self/${PROMOTER}/computer.localnetwork.planner.show/${rkey}`
	]);
	expect((await f.t.bookings.thread(promoter, thread.space)).links.plannerShow).toBe(rkey);
});

it("names no planner show for one that isn't the sender's, whatever the form says", async () => {
	const theirs = await f.t.planner.saveShow(await f.t.viewer(ADMIN), { details: { title: 'Not yours' }, lineup: [] });
	const forged = `at:space/${ADMIN}/computer.localnetwork.space.planner/self/${ADMIN}/computer.localnetwork.planner.show/${theirs}`;

	for (const query of [`&show=${theirs}`, '&show=junk', ''])
		await redirectOf(
			inquire(PROMOTER, { title: 'Rooftop Rave', message: 'Are you free?', plannerShow: forged }, f.project.slug, query)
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
	expect(await f.t.bookings.threadsFor(STRANGER)).toEqual([]);
});

it('keeps what was typed when the inquiry is refused', async () => {
	const result = await inquire(PROMOTER, { title: '', message: 'Are you free?' });

	expect(result).toMatchObject({
		status: 400,
		data: { error: 'Give the show a name', values: { title: '', message: 'Are you free?' } }
	});
	expect(await f.t.bookings.threadsFor(PROMOTER)).toEqual([]);
});

it("refuses an inquiry to a project that doesn't exist", async () => {
	await expect(inquire(PROMOTER, { title: 'Rooftop Rave' }, 'nobody')).rejects.toMatchObject({ status: 404 });
	await expect(
		callRoute(actions.default, {
			app: f.t,
			viewer: await f.t.viewer(PROMOTER),
			url: '/dashboard/bookings/new',
			form: { title: 'Rooftop Rave' }
		})
	).rejects.toMatchObject({ status: 404, body: { message: 'Project not found' } });
});

describe('to a listed DJ', () => {
	const PROFILE = `at://${STRANGER}/computer.localnetwork.profile/self`;

	/**
	 * Saves STRANGER's profile as Mara, with a fee in `currency` when there's a performer section and Take inquiries as
	 * `takesInquiries`, and lists them.
	 */
	const listMara = async (currency: string | null = 'EUR', takesInquiries = true) => {
		await f.t.profiles.save(await f.t.viewer(STRANGER), {
			basics: { name: 'Mara', location: { city: 'Leipzig', country: 'DE' } },
			performer: currency ? { fees: [{ tier: 'emerging', currency, minAmount: 200 }] } : undefined,
			takesInquiries,
			avatar: 'keep',
			swap: (await f.t.profiles.get(STRANGER))?.cid ?? null
		});
		await f.t.djListings.list(await f.t.viewer(ADMIN), STRANGER);
	};

	const loadedDj = async (did: string, dj = STRANGER) =>
		loadRoute<PageServerData>(load, {
			app: { ...f.t, geocoder: { enabled: false } },
			viewer: await f.t.viewer(did),
			url: `/dashboard/bookings/new?dj=${dj}`
		});

	it('opens with who they are and what they ask, and starts a thread with them', async () => {
		await listMara();
		const data = await loadedDj(PROMOTER);

		expect(data.to).toEqual({
			uri: PROFILE,
			name: 'Mara',
			avatarUrl: null,
			place: 'Leipzig, DE',
			href: `/@${STRANGER}`,
			dj: true
		});
		expect(data.values.currency).toBe('EUR');
		expect(data.asks).toEqual(['Fee: Emerging · from €200.']);

		const redirect = await redirectOf(
			callRoute(actions.default, {
				app: f.t,
				viewer: await f.t.viewer(PROMOTER),
				url: `/dashboard/bookings/new?dj=${STRANGER}`,
				form: { title: 'Rooftop Rave', message: 'Are you free?' }
			})
		);

		const [thread] = await f.t.bookings.threadsFor(STRANGER);
		expect(thread).toMatchObject({ title: 'Rooftop Rave', project: { uri: PROFILE, name: 'Mara' } });
		expect(redirect).toMatchObject({ status: 303, location: `/dashboard/bookings/${thread.skey}` });
	});

	it('looks the account up only once the DJ is listed and takes inquiries', async () => {
		const looked: string[] = [];
		const accounts = { view: (did: string) => (looked.push(did), f.t.accounts.view(did)) };

		const open = async () =>
			loadRoute<PageServerData>(load, {
				app: { ...f.t, geocoder: { enabled: false }, accounts },
				viewer: await f.t.viewer(PROMOTER),
				url: `/dashboard/bookings/new?dj=${STRANGER}`
			});

		await expect(open()).rejects.toMatchObject({ status: 404 });
		await listMara('EUR', false);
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

		await listMara(null);
		await expect(loadedDj(PROMOTER)).rejects.toMatchObject({ status: 404 });

		await listMara('EUR', false);
		await expect(loadedDj(PROMOTER)).rejects.toMatchObject({ status: 404 });

		await listMara();
		await expect(loadedDj(STRANGER)).rejects.toMatchObject({ status: 303, location: `/@${STRANGER}` });
		await expect(
			callRoute(actions.default, {
				app: f.t,
				viewer: await f.t.viewer(PROMOTER),
				url: '/dashboard/bookings/new?dj=not-a-did',
				form: { title: 'Rooftop Rave', message: 'Are you free?' }
			})
		).rejects.toMatchObject({ status: 404, body: { message: 'Pick a DJ to contact first' } });
	});
});
