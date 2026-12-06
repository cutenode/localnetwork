import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { showFormDefaults } from '#lib/shows.ts';
import type { ShowDetails } from '#lib/types.ts';
import { djServices, listedDj } from '#lib/server/testing/performers.ts';
import { ADMIN, CODJ, DJ, PROMOTER, STRANGER } from '#lib/server/testing/press-kits.ts';
import { writtenLog } from '#lib/server/testing/written-log.ts';
import { callRoute, loadRoute } from '#lib/testing/route-event.ts';
import type { PageServerData } from './$types';
import { actions, load } from './+page.server.ts';

/** Next year, so the shows stay upcoming. Berlin is on UTC+1 in November. */
const YEAR = new Date().getUTCFullYear() + 1;

const BERLIN = { city: 'Berlin', country: 'DE', latE6: 52_520_000, lngE6: 13_405_000 };

/** The announce form, filled in. */
const form = {
	name: 'Tidal Hours',
	date: `${YEAR}-11-07`,
	start: '23:00',
	city: 'Berlin',
	country: 'DE',
	latE6: String(BERLIN.latE6),
	lngE6: String(BERLIN.lngE6)
};

/** The show a promoter's inquiry asks about. */
const asked: ShowDetails = {
	title: 'Rooftop Rave',
	date: `${YEAR}-12-12T23:30:00+01:00`,
	venue: 'The Lot',
	location: BERLIN
};

let f: Awaited<ReturnType<typeof djServices>>;

afterEach(async () => {
	await f.t.audit.idle();
	await f.t.db.destroy();
});

/** The app with the geocoder off. */
const app = () => ({ ...f.t, geocoder: { enabled: false } });

/** The page's address for `rkey` (`new` for a new show), with `query`. */
const address = (rkey: string, query = '') => `/dashboard/shows/${rkey}${query}`;

/** The form's load for `did` (DJ unless given) at `rkey`, with `query`. */
const loaded = async (rkey: string, query = '', did = DJ) =>
	loadRoute<PageServerData>(load, {
		app: app(),
		viewer: await f.t.viewer(did),
		url: address(rkey, query),
		params: { rkey }
	});

/** What `did` sends with the `action` at the show `rkey`: the failure it comes back with, or the redirect it rejects with. */
const send = async (
	action: 'save' | 'delete',
	did: string,
	rkey: string,
	fields: Record<string, string> = {},
	query = ''
) =>
	callRoute(actions[action], {
		app: app(),
		viewer: await f.t.viewer(did),
		url: address(rkey, `?/${action}${query ? `&${query.slice(1)}` : ''}`),
		params: { rkey },
		form: fields
	});

describe('for a DJ', () => {
	beforeEach(async () => {
		f = await djServices({ admin: ADMIN, dj: DJ, manager: CODJ, capable: [ADMIN, DJ, CODJ, PROMOTER, STRANGER] });
	});

	/** DJ announces a show of their own, and its key. */
	async function announced() {
		await expect(send('save', DJ, 'new', form)).rejects.toMatchObject({ status: 303 });
		const [show] = await f.t.shows.forPerformer(f.team.uri);

		return show.uri.split('/').at(-1)!;
	}

	/** PROMOTER's inquiry to `performer` (DJ unless given), confirmed unless `confirm` is false; its key. */
	async function booking(performer = f.team.uri, confirm = true) {
		const promoter = await f.t.viewer(PROMOTER);
		await f.t.turnOn(PROMOTER, 'promoter');
		const space = await f.t.bookings.start({ actor: promoter, projectUri: performer, show: asked, message: 'Free?' });

		if (confirm) {
			await f.t.bookings.message({ actor: await f.t.viewer(DJ), space, text: 'Yes' });
			await f.t.bookings.setStatus({ actor: promoter, space, status: 'confirmed' });
		}

		return space.split('/').at(-1)!;
	}

	it('opens an empty form for a new show of their own', async () => {
		expect(await loaded('new')).toEqual({
			isNew: true,
			values: showFormDefaults,
			performer: { uri: f.team.uri, kind: 'dj', name: 'Neon Tide', href: f.team.href, avatarUrl: null },
			booking: null,
			geocoder: false,
			saved: null
		});
	});

	it('passes on what a save did, and nothing else from the address', async () => {
		expect((await loaded('new', '?saved=announced')).saved).toBe('announced');
		expect((await loaded('new', '?saved=updated')).saved).toBe('updated');
		expect((await loaded('new', '?saved=<b>')).saved).toBeNull();
	});

	it('fills a new show in from the confirmed booking it was opened from', async () => {
		const skey = await booking();

		expect((await loaded('new', `?booking=${skey}`)).values).toEqual({
			...showFormDefaults,
			name: 'Rooftop Rave',
			date: `${YEAR}-12-12`,
			start: '23:30',
			venue: 'The Lot',
			city: 'Berlin',
			country: 'DE',
			latE6: String(BERLIN.latE6),
			lngE6: String(BERLIN.lngE6)
		});
	});

	it("opens an empty form from a booking that isn't confirmed, isn't theirs or isn't there", async () => {
		const open = await booking(f.team.uri, false);
		await listedDj(f.t, ADMIN, STRANGER, { name: 'Squat' });
		const other = await f.t.teams.ensureDjSpace(await f.t.viewer(STRANGER), STRANGER);
		const theirs = await booking(other.uri, false);

		for (const skey of [open, theirs, 'missing'])
			expect(await loaded('new', `?booking=${skey}`)).toMatchObject({ values: showFormDefaults, booking: null });
	});

	it("opens the DJ's own empty form from a confirmed booking with an act they manage: only a DJ announces", async () => {
		const admin = await f.t.viewer(ADMIN);

		const profile = {
			name: 'Night Crew',
			kind: 'duo',
			genres: ['techno'],
			location: { city: 'Berlin', country: 'DE' }
		};

		const act = await f.t.projectAdmin.create({ actor: admin, profile });
		await f.t.projectAdmin.setManagers({ actor: admin, project: act, managers: [DJ] });
		const skey = await booking(act.uri);

		expect(await loaded('new', `?booking=${skey}`)).toMatchObject({
			values: showFormDefaults,
			booking: null,
			performer: { uri: f.team.uri }
		});
	});

	/** What the thread for the booking `skey` shows PROMOTER: its status, its timeline, and the shows it links to. */
	async function thread(skey: string) {
		const space = (await f.t.bookings.bySkey(skey))!;
		const read = await f.t.bookings.thread(await f.t.viewer(PROMOTER), space);

		return { status: read.thread.status, events: read.events.length, links: read.links };
	}

	it('notes a show announced from a booking in its thread, and nowhere public', async () => {
		const skey = await booking();
		const before = await thread(skey);

		expect((await loaded('new', `?booking=${skey}`)).booking).toBe(skey);
		await expect(send('save', DJ, 'new', { ...form, booking: skey })).rejects.toMatchObject({ status: 303 });
		const [show] = await f.t.shows.forPerformer(f.team.uri);

		expect(await thread(skey)).toEqual({
			...before,
			links: { ...before.links, announcedShow: { did: DJ, rkey: show.uri.split('/').at(-1) } }
		});
		expect(JSON.stringify(show.record)).not.toMatch(/booking|space/);
	});

	it('announces the show from a booking even when noting it there fails, and logs that', async () => {
		const skey = await booking();
		const { logger: log, notes } = writtenLog('warn');

		// SAFETY: it inherits every member of the real service; only `announced` is its own.
		const bookings = Object.assign(Object.create(f.t.bookings) as typeof f.t.bookings, {
			announced: async () => {
				throw new Error('space unreachable');
			}
		});

		await expect(
			callRoute(actions.save, {
				app: { ...app(), bookings },
				viewer: await f.t.viewer(DJ),
				url: address('new', '?/save'),
				params: { rkey: 'new' },
				form: { ...form, booking: skey },
				log
			})
		).rejects.toMatchObject({ status: 303 });

		expect(await f.t.shows.forPerformer(f.team.uri)).toHaveLength(1);
		expect((await thread(skey)).links.announcedShow).toBeNull();
		expect(notes()).toEqual([
			expect.objectContaining({
				level: 'warn',
				message: 'could not note an announced show in its booking',
				booking: skey
			})
		]);
	});

	it("announces the show without noting it in a booking it can't come from", async () => {
		const open = await booking(f.team.uri, false);

		for (const skey of [open, 'missing'])
			await expect(send('save', DJ, 'new', { ...form, booking: skey })).rejects.toMatchObject({ status: 303 });

		expect(await f.t.shows.forPerformer(f.team.uri)).toHaveLength(2);
		expect((await thread(open)).links.announcedShow).toBeNull();
	});

	it('opens a show they announced, and 404s for one that is not there', async () => {
		const rkey = await announced();

		expect(await loaded(rkey)).toMatchObject({ isNew: false, values: { name: 'Tidal Hours', start: '23:00' } });
		await expect(loaded('3m2ixkcvzq22c')).rejects.toMatchObject({ status: 404 });
	});

	it('announces a show and says so on its page', async () => {
		await expect(send('save', DJ, 'new', { ...form, venue: 'Halle Nord' })).rejects.toMatchObject({
			status: 303,
			location: expect.stringMatching(/^\/dashboard\/shows\/\w+\?saved=announced$/)
		});

		expect((await f.t.shows.forPerformer(f.team.uri)).map((show) => show.record.name)).toEqual(['Tidal Hours']);
	});

	it('edits a show from the versions its form opened on', async () => {
		const rkey = await announced();
		const { values } = await loaded(rkey);

		await expect(
			send('save', DJ, rkey, {
				...form,
				name: 'Tidal Hours (sold out)',
				showCid: values.showCid,
				eventCid: values.eventCid
			})
		).rejects.toMatchObject({ status: 303 });
		expect((await loaded(rkey)).values.name).toBe('Tidal Hours (sold out)');
	});

	it('keeps what was typed, the cancelled box too, and says what to fix', async () => {
		expect(await send('save', DJ, 'new', { ...form, name: '', cancelled: 'on' })).toMatchObject({
			status: 400,
			data: { error: 'Give the show a name', values: { date: form.date, cancelled: true } }
		});
		expect(await f.t.shows.forPerformer(f.team.uri)).toEqual([]);
	});

	it("deletes a show, back to their page, and says when there's no such show", async () => {
		const rkey = await announced();

		await expect(send('delete', DJ, rkey)).rejects.toMatchObject({ status: 303, location: `${f.team.href}#shows` });
		expect(await f.t.shows.forPerformer(f.team.uri)).toEqual([]);
		expect(await send('delete', DJ, rkey)).toMatchObject({ status: 404, data: { error: 'That show does not exist' } });
	});

	it('is a 404 for a performer the address names that nobody is', async () => {
		const query = `?performer=${encodeURIComponent('at://did:plc:root/computer.localnetwork.listing/3kmissing')}`;

		await expect(loaded('new', query)).rejects.toMatchObject({ status: 404, body: { message: 'Performer not found' } });
	});

	it('refuses to announce for another DJ, even someone who manages them', async () => {
		const query = `?performer=${encodeURIComponent(f.team.uri)}`;

		expect(await send('save', CODJ, 'new', form, query)).toMatchObject({ status: 403 });
		expect(await f.t.shows.forPerformer(f.team.uri)).toEqual([]);
	});
});
