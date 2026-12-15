import { XRPCError } from '@atproto/api';
import type { JsonObject } from '@atproto/lex-json';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CALENDAR_EVENT, COLLECTION } from '#lib/nsid.ts';
import { EVENT_STATUS } from '#lib/shows.ts';
import { recordCid } from '../atproto/repo-client';
import { ForbiddenError, NotFoundError, ReauthError } from '../core';
import { HappyViewClient, HappyViewError } from '../happyview/client';
import { IndexedRepo } from '../happyview/indexed';
import { silentLogger } from '../logger';
import { createTestServices, ROOT } from '../testing/core';
import { parseSpaceUri } from '../atproto/spaces';
import { listedDj } from '../testing/performers';
import { type FollowedListing, FollowService } from './follows';
import { GEO } from './calendar-event';
import { eventRecord, type ShowEdit, type ShowInput, ShowService, showEvent } from './shows';

const ADMIN = 'did:plc:admin';

const DJ = 'did:plc:dj';

const FAN = 'did:plc:fan';

/** An account whose session can't write to its repo (signed out since, or a PDS that lost it). */
const LAPSED = 'did:plc:lapsed';

const BERLIN = { latE6: 52_520_000, lngE6: 13_405_000 };

/** Next year, so the shows stay upcoming. Berlin is on UTC+1 in November. */
const YEAR = new Date().getUTCFullYear() + 1;

const missingScope = () =>
	new XRPCError(403, 'ScopeMissingError', 'Missing required scope "repo:computer.localnetwork.follow"');

const input = (overrides: Partial<ShowInput> = {}): ShowInput => ({
	name: 'Tidal Hours',
	date: `${YEAR}-11-07`,
	start: '23:00',
	end: '06:00',
	venue: 'Halle Nord',
	location: { city: 'Berlin', country: 'DE', ...BERLIN },
	tickets: 'https://tickets.example/tidal',
	cancelled: false,
	...overrides
});

describe('shows and follows', () => {
	let t: Awaited<ReturnType<typeof createTestServices>>;
	/** Neon Tide, a listed DJ, by their profile's URI. */
	let dj: string;
	/** Kiln, a listed party, by its listing. */
	let party: FollowedListing;

	beforeEach(async () => {
		t = await createTestServices({
			admins: [ADMIN],
			capable: [ADMIN, DJ, FAN],
			flagOverrides: { spacePages: true }
		});
		dj = await listedDj(t, ADMIN, DJ, { name: 'Neon Tide' });

		const admin = await t.viewer(ADMIN);
		const space = await t.parties.start(admin, { basics: { name: 'Kiln' }, avatar: 'keep', publish: true });
		await t.sharedSpaces.setListed(admin, space, true);
		party = { uri: `at://${ROOT}/${COLLECTION.listing}/${parseSpaceUri(space)!.skey}`, name: 'Kiln', space };
	});

	afterEach(async () => {
		await t.audit.idle();
		await t.db.destroy();
	});

	/** The keys of the shows and calendar events in `did`'s repo. */
	const showsIn = (did: string) =>
		[...t.net.records.keys()].filter((key) =>
			[COLLECTION.show, CALENDAR_EVENT].some((collection) => key.startsWith(`${did}|${collection}|`))
		);

	const record = (did: string, collection: string, uri: string) =>
		t.net.records.get(`${did}|${collection}|${uri.split('/').at(-1)}`)?.value;

	/** A directory with HappyView's admin API, which records the backfills asked for. */
	const adminDirectory = () => {
		const backfills: unknown[] = [];

		const directory = new HappyViewClient({
			url: 'http://happyview.test',
			apiKey: 'key',
			fetch: async (resource, init) => {
				const request = new Request(resource, init);

				if (new URL(request.url).pathname !== '/admin/backfill') return t.happyView.fetch(request);
				backfills.push(await request.json());

				return Response.json({ id: 'job' });
			}
		});

		return { directory, backfills };
	};

	describe('FollowService', () => {
		it("follows from the follower's own repo once, counts it, and unfollows by deleting it", async () => {
			const fan = await t.viewer(FAN);

			await t.follows.follow(fan, party);
			await t.follows.follow(fan, party);
			const follows = [...t.net.records.values()].filter((stored) => stored.uri.includes(COLLECTION.follow));
			expect(follows.map((stored) => [stored.uri.split('/')[2], stored.value.subject])).toEqual([[FAN, party.uri]]);
			expect(await t.follows.state(party, FAN)).toEqual({ followers: 1, following: true });
			expect(await t.follows.state(party, undefined)).toEqual({ followers: 1, following: false });

			await t.follows.unfollow(fan, party);
			await t.follows.unfollow(fan, party);
			expect(t.net.records.has(follows[0].uri.split('/').slice(2).join('|'))).toBe(false);
			expect(await t.follows.state(party, FAN)).toEqual({ followers: 0, following: false });
			expect((await t.audit.list({ action: 'follow' })).map((entry) => entry.action)).toEqual([
				'follow.delete',
				'follow.create'
			]);
		});

		it('deletes every follow an account has of a party when it unfollows', async () => {
			const fan = await t.viewer(FAN);
			const client = t.net.client(FAN);
			const follow = { $type: COLLECTION.follow, subject: party.uri, createdAt: '2026-10-01T00:00:00.000Z' };
			await client.createRecord({ collection: COLLECTION.follow, record: follow });
			await client.createRecord({ collection: COLLECTION.follow, record: follow });
			expect(await t.follows.state(party, FAN)).toEqual({ followers: 1, following: true });

			await t.follows.unfollow(fan, party);
			expect([...t.net.records.keys()].filter((key) => key.startsWith(`${FAN}|${COLLECTION.follow}|`))).toEqual([]);
			expect(await t.follows.state(party, FAN)).toEqual({ followers: 0, following: false });
		});

		it("says following isn't available while the directory is down", async () => {
			const down = new HappyViewClient({
				url: 'http://happyview.test',
				fetch: () => Promise.reject(new Error('down'))
			});

			const follows = new FollowService(t.core, down, 0);
			const fan = await t.viewer(FAN);

			for (const change of [() => follows.follow(fan, party), () => follows.unfollow(fan, party)])
				await expect(change()).rejects.toMatchObject({
					status: 503,
					message: "Following isn't available right now. Try again in a minute."
				});
		});

		it("has HappyView re-read the follower's follows when it doesn't serve a new one in time", async () => {
			const { directory, backfills } = adminDirectory();
			// HappyView never hears of the write, as when Jetstream drops it.
			t.net.onRecord = async () => {};

			await new FollowService(t.core, directory, 0).follow(await t.viewer(FAN), party);
			expect(backfills).toEqual([{ collection: COLLECTION.follow, dids: [FAN] }]);
		});

		it("says the account's server can't, rather than asking again, when a fresh sign-in didn't get the scope", async () => {
			await t.accounts.recordLogin({
				did: FAN,
				handle: null,
				pdsUrl: null,
				grantedScope: 'atproto',
				spacesCapable: false,
				publicWrites: false
			});
			t.net.failWrites(FAN, 1, missingScope());
			const failed = t.follows.follow(await t.viewer(FAN), party);
			await expect(failed).rejects.toThrow("Your account's server doesn't allow this yet");
			await expect(failed).rejects.not.toBeInstanceOf(ReauthError);
		});

		it('asks to sign in again when the session is gone or lacks the scope, and passes other failures on', async () => {
			const fan = await t.viewer(FAN);

			await expect(t.follows.follow(await t.viewer(LAPSED), party)).rejects.toThrow(ReauthError);
			t.net.failWrites(FAN, 1, missingScope());
			await expect(t.follows.follow(fan, party)).rejects.toMatchObject({
				status: 401,
				message: 'Sign in again to follow'
			});
			t.net.failWrites(FAN);
			await expect(t.follows.follow(fan, party)).rejects.toBeInstanceOf(XRPCError);
			expect(await t.follows.state(party, FAN)).toEqual({ followers: 0, following: false });
		});

		it("doesn't follow a party that isn't listed", async () => {
			await t.sharedSpaces.setListed(await t.viewer(ADMIN), party.space, false);

			await expect(t.follows.follow(await t.viewer(FAN), party)).rejects.toBeInstanceOf(NotFoundError);
		});
	});

	describe('ShowService', () => {
		/** The edit of the show at `rkey` from its form as HappyView serves it now, as the DJ opens it. */
		const opened = async (rkey: string): Promise<ShowEdit> => {
			const values = await t.shows.values(await t.viewer(DJ), dj, rkey);

			return { rkey, showCid: values?.showCid ?? '', eventCid: values?.eventCid || null };
		};

		it("announces a calendar event in the DJ's repo, and a show pointing at it that listings find", async () => {
			const ref = await t.shows.save(await t.viewer(DJ), dj, input());

			const event = record(DJ, CALENDAR_EVENT, ref.uri);
			expect(event).toEqual({
				$type: CALENDAR_EVENT,
				name: 'Tidal Hours',
				startsAt: `${YEAR}-11-07T23:00:00+01:00`,
				endsAt: `${YEAR}-11-08T06:00:00+01:00`,
				mode: 'community.lexicon.calendar.event#inperson',
				status: EVENT_STATUS.scheduled,
				locations: [
					{ $type: 'community.lexicon.location.address', locality: 'Berlin', country: 'DE', name: 'Halle Nord' },
					{ $type: 'community.lexicon.location.geo', latitude: '52.52', longitude: '13.405', name: 'Halle Nord' }
				],
				uris: [{ uri: 'https://tickets.example/tidal', name: 'Tickets' }],
				createdAt: expect.any(String)
			});

			const eventRef = t.net.records.get(`${DJ}|${CALENDAR_EVENT}|${ref.uri.split('/').at(-1)}`)!;
			// The show only ties the event to the performer; listings read the rest from the event.
			expect(record(DJ, COLLECTION.show, ref.uri)).toEqual({
				$type: COLLECTION.show,
				performer: dj,
				event: { uri: eventRef.uri, cid: eventRef.cid },
				createdAt: expect.any(String)
			});

			const [listed] = await t.shows.forPerformer(dj);
			expect(listed).toMatchObject({ uri: ref.uri, did: DJ, performer: { uri: dj, name: 'Neon Tide' } });
			expect(listed.event).toEqual({
				name: 'Tidal Hours',
				startsAt: event?.startsAt,
				endsAt: event?.endsAt,
				venue: 'Halle Nord',
				location: { city: 'Berlin', country: 'DE', ...BERLIN },
				status: EVENT_STATUS.scheduled,
				tickets: 'https://tickets.example/tidal'
			});
			expect(
				(await t.shows.upcoming({ near: { lat: 52.5, lng: 13.4 }, radiusKm: 25 })).items[0].distanceKm
			).toBeLessThan(5);
			expect((await t.shows.upcoming({ follower: FAN })).items).toEqual([]);
			await t.follows.follow(await t.viewer(FAN), (await t.profiles.get(DJ))!);
			expect((await t.shows.upcoming({ follower: FAN })).items.map((show) => show.uri)).toEqual([ref.uri]);
			expect((await t.audit.list({ action: 'show.save' }))[0].summary).toBe(
				'Announced the show “Tidal Hours” for Neon Tide'
			);
		});

		it('writes the event and the show together, so a failed write leaves neither', async () => {
			t.net.failWrites(DJ);
			await expect(t.shows.save(await t.viewer(DJ), dj, input())).rejects.toBeInstanceOf(XRPCError);
			expect(showsIn(DJ)).toEqual([]);
		});

		it("has HappyView re-read the DJ's shows and events when it doesn't serve a write in time", async () => {
			const { directory, backfills } = adminDirectory();
			t.net.onRecord = async () => {};

			const shows = new ShowService(
				t.core,
				t.performerRegistry,
				directory,
				new IndexedRepo(directory, silentLogger, 0),
				0
			);

			await shows.save(await t.viewer(DJ), dj, input());
			const reread = [COLLECTION.show, CALENDAR_EVENT].map((collection) => ({ collection, dids: [DJ] }));
			expect(backfills).toEqual(expect.arrayContaining(reread));
			expect(backfills).toHaveLength(2);
		});

		it("has HappyView re-read every performer's shows in one job", async () => {
			const { directory, backfills } = adminDirectory();

			await new ShowService(t.core, t.performerRegistry, directory, t.indexedRepo, 0).reindexPerformers();
			expect(backfills).toEqual([{ collection: COLLECTION.show, dids: [DJ] }]);
		});

		it('lets only the DJ announce their own shows', async () => {
			await expect(t.shows.save(await t.viewer(FAN), dj, input())).rejects.toEqual(
				new ForbiddenError('Only the DJ can announce their own shows')
			);
			await expect(
				t.shows.save(await t.viewer(LAPSED), `at://${LAPSED}/${COLLECTION.profile}/self`, input())
			).rejects.toMatchObject({ status: 401, message: 'Sign in again to announce shows' });
			await expect(
				t.shows.save(await t.viewer(DJ), `at://${DJ}/${COLLECTION.show}/3kshow`, input())
			).rejects.toBeInstanceOf(NotFoundError);
		});

		it('spots an event another app changed, and points the show at its new version when edited, keeping what the other app added', async () => {
			const me = await t.viewer(DJ);
			const ref = await t.shows.save(me, dj, input());
			const rkey = ref.uri.split('/').at(-1)!;
			const event = record(DJ, CALENDAR_EVENT, ref.uri)!;

			await t.net.client(DJ).putRecord({
				collection: CALENDAR_EVENT,
				rkey,
				record: { ...event, name: 'Tidal Hours (sold out)', description: 'Doors at 22:00' }
			});

			const shows = await t.shows.forPerformer(dj);
			expect(await t.shows.edited(DJ, shows)).toEqual([ref.uri]);
			expect(await t.shows.edited(FAN, shows)).toEqual([]);
			expect(await t.shows.values(me, dj, rkey)).toMatchObject({
				name: 'Tidal Hours (sold out)',
				date: `${YEAR}-11-07`,
				start: '23:00',
				end: '06:00',
				venue: 'Halle Nord',
				city: 'Berlin',
				latE6: String(BERLIN.latE6),
				tickets: 'https://tickets.example/tidal',
				cancelled: false
			});

			await t.shows.save(
				me,
				dj,
				input({ name: 'Tidal Hours (sold out)', start: '22:00', end: undefined }),
				await opened(rkey)
			);
			const moved = record(DJ, CALENDAR_EVENT, ref.uri)!;
			expect(moved).toMatchObject({ startsAt: `${YEAR}-11-07T22:00:00+01:00`, status: EVENT_STATUS.rescheduled });
			expect(moved).toMatchObject({ description: 'Doors at 22:00', createdAt: event.createdAt });
			expect(moved.endsAt).toBeUndefined();
			expect(await t.shows.edited(DJ, await t.shows.forPerformer(dj))).toEqual([]);
			expect((await t.shows.forPerformer(dj))[0].event).toMatchObject({
				name: 'Tidal Hours (sold out)',
				status: EVENT_STATUS.rescheduled
			});

			// A show that moved stays marked as moved through later edits.
			await t.shows.save(me, dj, input({ name: 'Tidal Hours', start: '22:00', end: undefined }), await opened(rkey));
			expect(record(DJ, CALENDAR_EVENT, ref.uri)).toMatchObject({
				name: 'Tidal Hours',
				status: EVENT_STATUS.rescheduled
			});

			await t.shows.save(me, dj, input({ start: '22:00', cancelled: true }), await opened(rkey));
			expect((await t.shows.forPerformer(dj))[0].event.status).toBe(EVENT_STATUS.cancelled);
			expect(await t.shows.values(me, dj, rkey)).toMatchObject({ cancelled: true, end: '06:00' });
		});

		it('replaces only its own ticket link when edited, keeping links other apps added to the event', async () => {
			const me = await t.viewer(DJ);
			const ref = await t.shows.save(me, dj, input());
			const rkey = ref.uri.split('/').at(-1)!;
			const event = record(DJ, CALENDAR_EVENT, ref.uri)!;
			const rsvp = { uri: 'https://rsvp.example/tidal', name: 'RSVP' };
			const stream = { uri: 'https://stream.example/tidal' };
			const presale = { uri: 'https://tickets.example/tidal-2', name: 'Presale' };

			await t.net.client(DJ).putRecord({
				collection: CALENDAR_EVENT,
				rkey,
				record: { ...event, uris: [rsvp, { uri: 'https://tickets.example/tidal', name: 'Tickets' }, stream, presale] }
			});
			expect((await t.shows.values(me, dj, rkey))?.tickets).toBe('https://tickets.example/tidal');

			await t.shows.save(me, dj, input({ tickets: 'https://tickets.example/tidal-2' }), await opened(rkey));
			expect(record(DJ, CALENDAR_EVENT, ref.uri)?.uris).toEqual([
				{ uri: 'https://tickets.example/tidal-2', name: 'Tickets' },
				rsvp,
				stream
			]);
			expect((await t.shows.forPerformer(dj))[0].event.tickets).toBe('https://tickets.example/tidal-2');

			await t.shows.save(me, dj, input({ tickets: undefined }), await opened(rkey));
			expect(record(DJ, CALENDAR_EVENT, ref.uri)?.uris).toEqual([rsvp, stream]);
			expect(await t.shows.values(me, dj, rkey)).toMatchObject({ tickets: '' });
		});

		it('only lands an edit on the versions its form showed, before writing anything', async () => {
			const { directory, backfills } = adminDirectory();

			const shows = new ShowService(
				t.core,
				t.performerRegistry,
				directory,
				new IndexedRepo(directory, silentLogger, 0),
				0
			);

			const me = await t.viewer(DJ);
			const ref = await t.shows.save(me, dj, input());
			const rkey = ref.uri.split('/').at(-1)!;
			const client = t.net.client(DJ);
			const stored = (collection: string) => t.net.records.get(`${DJ}|${collection}|${rkey}`)!;
			const form = await opened(rkey);
			expect(form).toEqual({ rkey, showCid: ref.cid, eventCid: stored(CALENDAR_EVENT).cid });

			// Another calendar app changes the event while the form is open, and HappyView picks it up.
			const event = stored(CALENDAR_EVENT);
			await client.putRecord({ collection: CALENDAR_EVENT, rkey, record: { ...event.value, name: 'Elsewhere' } });
			const changed = stored(CALENDAR_EVENT);

			await expect(shows.save(me, dj, input({ name: 'Edited' }), form)).rejects.toMatchObject({
				status: 409,
				message: 'This show changed since you opened it. Reload and try again.'
			});
			expect(stored(CALENDAR_EVENT)).toEqual(changed);
			expect(stored(COLLECTION.show).cid).toBe(ref.cid);

			// So is a show changed alone, without the event being written first.
			const reopened = await opened(rkey);
			const show = stored(COLLECTION.show);
			await client.putRecord({ collection: COLLECTION.show, rkey, record: { ...show.value, name: 'Other' } });
			await expect(shows.save(me, dj, input({ name: 'Edited' }), reopened)).rejects.toMatchObject({ status: 409 });
			expect(stored(CALENDAR_EVENT)).toEqual(changed);
			// HappyView has these versions, so there's nothing to re-read.
			expect(backfills).toEqual([]);

			await shows.save(me, dj, input({ name: 'Edited' }), await opened(rkey));
			expect(stored(CALENDAR_EVENT).value).toMatchObject({ name: 'Edited' });
		});

		it("won't save over an event or show HappyView hasn't served yet, and asks to reload", async () => {
			const { directory, backfills } = adminDirectory();

			const shows = new ShowService(
				t.core,
				t.performerRegistry,
				directory,
				new IndexedRepo(directory, silentLogger, 0),
				0
			);

			const me = await t.viewer(DJ);
			const ref = await t.shows.save(me, dj, input());
			const rkey = ref.uri.split('/').at(-1)!;
			const event = t.net.records.get(`${DJ}|${CALENDAR_EVENT}|${rkey}`)!;
			const show = t.net.records.get(`${DJ}|${COLLECTION.show}|${rkey}`)!;

			// Another calendar app changes the event, and HappyView hasn't heard yet.
			const ingest = t.net.onRecord;
			t.net.onRecord = async () => {};

			const changed = { ...event.value, description: 'Doors at 22:00' };
			await t.net.client(DJ).putRecord({ collection: CALENDAR_EVENT, rkey, record: changed });

			await expect(shows.save(me, dj, input({ name: 'Tidal Hours (late)' }), await opened(rkey))).rejects.toMatchObject(
				{
					status: 409,
					message: 'This show changed since you opened it. Reload and try again.'
				}
			);
			expect(record(DJ, CALENDAR_EVENT, ref.uri)).toEqual(changed);
			expect(t.net.records.get(`${DJ}|${COLLECTION.show}|${rkey}`)).toEqual(show);
			const reread = [COLLECTION.show, CALENDAR_EVENT].map((collection) => ({ collection, dids: [DJ] }));
			expect(backfills).toEqual(expect.arrayContaining(reread));
			expect(backfills).toHaveLength(2);

			// Once HappyView has it, the edit goes on it and keeps what the other app added.
			t.net.onRecord = ingest;
			const current = t.net.records.get(`${DJ}|${CALENDAR_EVENT}|${rkey}`)!;
			await ingest({ did: DJ, collection: CALENDAR_EVENT, rkey, cid: current.cid, record: current.value });
			await shows.save(me, dj, input({ name: 'Tidal Hours (late)' }), await opened(rkey));
			expect(record(DJ, CALENDAR_EVENT, ref.uri)).toMatchObject({
				name: 'Tidal Hours (late)',
				description: 'Doors at 22:00'
			});
		});

		it("stops an edit over a show HappyView hasn't served, and marks it for the DJ to review", async () => {
			const me = await t.viewer(DJ);
			const ref = await t.shows.save(me, dj, input());
			const rkey = ref.uri.split('/').at(-1)!;
			const show = t.net.records.get(`${DJ}|${COLLECTION.show}|${rkey}`)!;

			// The show alone changes somewhere HappyView hasn't heard of yet.
			const ingest = t.net.onRecord;
			t.net.onRecord = async () => {};

			await t.net.client(DJ).putRecord({ collection: COLLECTION.show, rkey, record: { ...show.value, name: 'Other' } });

			t.net.onRecord = ingest;

			await expect(
				t.shows.save(me, dj, input({ name: 'Tidal Hours (late)' }), await opened(rkey))
			).rejects.toMatchObject({
				status: 409
			});
			expect(record(DJ, COLLECTION.show, ref.uri)).toMatchObject({ name: 'Other' });
			expect(await t.shows.edited(DJ, await t.shows.forPerformer(dj))).toEqual([ref.uri]);
		});

		it("asks to reload an edit when HappyView doesn't have the show's event yet, and passes other failures on", async () => {
			const me = await t.viewer(DJ);
			const ref = await t.shows.save(me, dj, input());
			const rkey = ref.uri.split('/').at(-1)!;
			await t.happyView.ingest({ did: DJ, collection: CALENDAR_EVENT, rkey, cid: '', record: null });

			await expect(t.shows.save(me, dj, input({ name: 'Edited' }), await opened(rkey))).rejects.toMatchObject({
				status: 409
			});
			t.net.failWrites(DJ);
			await expect(t.shows.save(me, dj, input({ name: 'Edited' }), await opened(rkey))).rejects.toBeInstanceOf(
				XRPCError
			);
			expect(record(DJ, CALENDAR_EVENT, ref.uri)).toMatchObject({ name: 'Tidal Hours' });
		});

		it("won't read a show for its form or write over one while HappyView is down, and marks none edited", async () => {
			const me = await t.viewer(DJ);
			const ref = await t.shows.save(me, dj, input());
			const rkey = ref.uri.split('/').at(-1)!;
			const listed = await t.shows.forPerformer(dj);

			const down = new HappyViewClient({
				url: 'http://happyview.test',
				fetch: async () => new Response('down', { status: 503 })
			});

			const shows = new ShowService(t.core, t.performerRegistry, down, new IndexedRepo(down, silentLogger, 0), 0);

			await expect(shows.values(me, dj, rkey)).rejects.toBeInstanceOf(HappyViewError);
			await expect(shows.save(me, dj, input({ name: 'Edited' }), await opened(rkey))).rejects.toBeInstanceOf(
				HappyViewError
			);
			await expect(shows.remove(me, dj, rkey)).rejects.toBeInstanceOf(HappyViewError);
			expect(record(DJ, CALENDAR_EVENT, ref.uri)).toMatchObject({ name: 'Tidal Hours' });
			expect(await shows.edited(DJ, listed)).toEqual([]);
		});

		it("deletes a show's event even when HappyView doesn't have it", async () => {
			const me = await t.viewer(DJ);
			const ref = await t.shows.save(me, dj, input());
			const rkey = ref.uri.split('/').at(-1)!;
			await t.happyView.ingest({ did: DJ, collection: CALENDAR_EVENT, rkey, cid: '', record: null });

			await t.shows.remove(me, dj, rkey);
			expect(showsIn(DJ)).toEqual([]);
			expect((await t.audit.list({ action: 'show.delete' }))[0].summary).toBe('Deleted a show for Neon Tide');
		});

		it('deletes a show and its event, and finds only shows of the performer asked about', async () => {
			const me = await t.viewer(DJ);
			const ref = await t.shows.save(me, dj, input());
			const rkey = ref.uri.split('/').at(-1)!;

			const other = await listedDj(t, ADMIN, ADMIN, { name: 'Kiln' });

			await expect(t.shows.values(me, other, rkey)).rejects.toBeInstanceOf(ForbiddenError);
			await expect(
				t.shows.save(me, dj, input(), { rkey: 'missing', showCid: ref.cid, eventCid: null })
			).rejects.toBeInstanceOf(NotFoundError);
			await expect(t.shows.remove(me, other, rkey)).rejects.toBeInstanceOf(ForbiddenError);

			await t.shows.remove(me, dj, rkey);
			expect(record(DJ, COLLECTION.show, ref.uri)).toBeUndefined();
			expect(record(DJ, CALENDAR_EVENT, ref.uri)).toBeUndefined();
			expect(await t.shows.forPerformer(dj)).toEqual([]);
			expect(await t.shows.values(me, dj, rkey)).toBeNull();
			expect((await t.audit.list({ action: 'show.delete' }))[0].summary).toBe(
				'Deleted the show “Tidal Hours” for Neon Tide'
			);
		});

		it("opens an empty form for a show whose event doesn't fit, and lists neither it nor a show that doesn't fit", async () => {
			const me = await t.viewer(DJ);
			const ref = await t.shows.save(me, dj, input());
			const rkey = ref.uri.split('/').at(-1)!;
			const event = record(DJ, CALENDAR_EVENT, ref.uri)!;
			const empty = { name: '', date: '', start: '22:00', end: '', venue: '', city: '', tickets: '' };

			// Another calendar app writes an event its lexicon doesn't allow.
			await t.net.client(DJ).putRecord({ collection: CALENDAR_EVENT, rkey, record: { ...event, startsAt: 'soon' } });
			expect(await t.shows.values(me, dj, rkey)).toMatchObject({ ...empty, showCid: ref.cid });

			// Or one the lexicon allows, with a place of a kind listings can't read.
			const placeless = { ...event, name: 'Renamed', locations: [{ $type: 'example.place', name: 7 }] };
			await t.net.client(DJ).putRecord({ collection: CALENDAR_EVENT, rkey, record: placeless });
			expect(await t.shows.values(me, dj, rkey)).toMatchObject(empty);

			// The directory lists one with coordinates, but without a city there's nothing for listings to show.
			const cityless = { ...event, locations: [{ $type: GEO, latitude: '52.52', longitude: '13.405' }] };
			await t.net.client(DJ).putRecord({ collection: CALENDAR_EVENT, rkey, record: cityless });
			expect(await t.shows.forPerformer(dj)).toEqual([]);

			// The DJ can write it again from the form.
			await t.shows.save(me, dj, input({ name: 'Written again' }), await opened(rkey));
			expect((await t.shows.forPerformer(dj)).map((show) => show.event.name)).toEqual(['Written again']);

			// A show the directory holds that its lexicon doesn't allow is neither listed nor opened, though its event reads.
			const broken = { ...record(DJ, COLLECTION.show, ref.uri), createdAt: 'soon' };
			const written = record(DJ, CALENDAR_EVENT, ref.uri)!;
			await t.happyView.seed([
				{ did: DJ, collection: CALENDAR_EVENT, rkey: 'broken', cid: await recordCid(written), record: written },
				{ did: DJ, collection: COLLECTION.show, rkey: 'broken', cid: await recordCid(broken), record: broken }
			]);
			expect((await t.shows.forPerformer(dj)).map((show) => show.uri)).toEqual([ref.uri]);
			expect(await t.shows.values(me, dj, 'broken')).toBeNull();
		});
	});

	describe('showEvent', () => {
		const event = (fields: JsonObject = {}) => ({
			$type: CALENDAR_EVENT,
			name: 'Tidal Hours',
			startsAt: `${YEAR}-11-07T22:00:00Z`,
			locations: [
				{ $type: 'community.lexicon.location.address', locality: 'Berlin', country: 'de', name: 'Halle Nord' },
				{ $type: 'community.lexicon.location.geo', latitude: '52.52', longitude: '13.405' }
			],
			createdAt: '2026-10-01T00:00:00.000Z',
			...fields
		});

		it("reads another app's event on the venue's clock, with only a web ticket link", () => {
			expect(
				showEvent(
					event({
						endsAt: `${YEAR}-11-08T05:00:00Z`,
						status: EVENT_STATUS.rescheduled,
						uris: [{ uri: 'https://rsvp.example/tidal' }, { uri: 'https://tickets.example/tidal', name: 'Tickets' }]
					})
				)
			).toEqual({
				name: 'Tidal Hours',
				startsAt: `${YEAR}-11-07T23:00:00+01:00`,
				endsAt: `${YEAR}-11-08T06:00:00+01:00`,
				venue: 'Halle Nord',
				location: { city: 'Berlin', country: 'DE', ...BERLIN },
				status: EVENT_STATUS.rescheduled,
				tickets: 'https://tickets.example/tidal'
			});

			const scripted = showEvent(event({ uris: [{ uri: 'JavaScript:alert(1)', name: 'Tickets' }] }));
			expect(scripted).not.toHaveProperty('tickets');

			const [address, geo] = event().locations;
			const inState = showEvent(event({ locations: [{ ...address, region: 'Berlin' }, geo] }));
			expect(inState?.location).toEqual({ city: 'Berlin', region: 'Berlin', country: 'DE', ...BERLIN });
		});

		it('reads an event whose locations also hold a place, as the calendar event lexicon now allows', () => {
			const place = {
				$type: 'community.lexicon.location.place',
				name: 'Halle Nord',
				level: 'community.lexicon.location.place#venue',
				locations: [{ $type: 'community.lexicon.location.geo', latitude: '52.52', longitude: '13.405' }]
			};

			expect(showEvent(event({ locations: [...event().locations, place] }))).toMatchObject({
				venue: 'Halle Nord',
				location: { city: 'Berlin', country: 'DE', ...BERLIN }
			});
		});

		it("reads no show from an event its lexicon doesn't allow, or without a name that fits, a start, a city or coordinates on Earth", () => {
			const { startsAt: _, ...startless } = event();
			const [address, geo] = startless.locations;

			expect(showEvent(startless)).toBeNull();

			for (const fields of [
				// Its lexicon doesn't allow it.
				{ endsAt: 'late' },
				{ name: '' },
				{ name: 'x'.repeat(121) },
				{ name: '\u0301'.repeat(601) },
				{ locations: [geo] },
				{ locations: [{ ...address, country: 'DEU' }, geo] },
				{ locations: [address] },
				{ locations: [address, { ...geo, latitude: '' }] },
				{ locations: [address, { ...geo, latitude: '91' }] },
				{ locations: [address, { ...geo, longitude: '-180.5' }] }
			])
				expect(showEvent(event(fields)), JSON.stringify(fields)).toBeNull();

			expect(showEvent(event({ name: 'x'.repeat(120) }))?.name).toHaveLength(120);
		});
	});

	describe('eventName', () => {
		it('names only a calendar event, without asking the directory about anything else', async () => {
			const read = vi.spyOn(t.indexedRepo, 'getRecords');

			expect(await t.shows.eventName(`at://${DJ}/${COLLECTION.show}/3kshow`)).toBeNull();
			expect(await t.shows.eventName('not a uri')).toBeNull();
			expect(read).not.toHaveBeenCalled();
		});
	});

	describe('eventRecord', () => {
		/** The event as it was before an edit. */
		const previous = (startsAt: string, status: string = EVENT_STATUS.scheduled) => ({
			name: 'Tidal Hours',
			startsAt,
			status,
			createdAt: '2026-10-01T00:00:00.000Z'
		});

		it('marks a show rescheduled when its start moves, comparing instants, and keeps it so', () => {
			// 23:00 in Berlin is 22:00 UTC, however it's written.
			expect(eventRecord(input(), previous(`${YEAR}-11-07T22:00:00.000Z`)).status).toBe(EVENT_STATUS.scheduled);
			expect(eventRecord(input(), previous(`${YEAR}-11-07T22:00:00Z`)).status).toBe(EVENT_STATUS.scheduled);
			expect(eventRecord(input({ start: '22:00' }), previous(`${YEAR}-11-07T22:00:00Z`)).status).toBe(
				EVENT_STATUS.rescheduled
			);
			const moved = previous(`${YEAR}-11-07T23:00:00+01:00`, EVENT_STATUS.rescheduled);
			expect(eventRecord(input(), moved).status).toBe(EVENT_STATUS.rescheduled);
			expect(eventRecord(input()).status).toBe(EVENT_STATUS.scheduled);
		});

		it('ends a show the same day when its end is after its start, and keeps the region', () => {
			const event = eventRecord(
				input({
					start: '20:00',
					end: '23:30',
					location: { city: 'Berlin', region: 'Berlin', country: 'DE', ...BERLIN }
				})
			);

			expect(event.endsAt).toBe(`${YEAR}-11-07T23:30:00+01:00`);
			expect(event.locations).toContainEqual(expect.objectContaining({ locality: 'Berlin', region: 'Berlin' }));
		});
	});
});
