import { XRPCError } from '@atproto/api';
import { TID } from '@atproto/common-web';
import * as fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bookingActions, bookingGroup, type BookingRole } from '#lib/bookings.page-only.ts';
import { COLLECTION, SPACE_TYPE } from '#lib/nsid.ts';
import type { PerformerSection } from '#lib/types.ts';
import { performerUri } from '#lib/server/performer-uri.ts';
import { RecordValidationError } from '../atproto/lexicons';
import { memberSpacePolicy } from '../atproto/repo-client';
import { bookingSpace, parseSpaceRecordUri, parseSpaceUri, spaceRecordUri } from '../atproto/spaces';
import { ForbiddenError, NotFoundError } from '../core';
import { HappyViewError } from '../happyview/client';
import { createProjections } from '../sync/projections';
import { createTestServices, ROOT } from '../testing/core';
import { listedDj } from '../testing/performers';
import { FakeRootClient } from '../testing/fakes';
import type { BookingRecord } from './bookings';

const ADMIN = 'did:plc:admin';

/** A moderator, who can't write in a booking thread they aren't in. */
const MOD = 'did:plc:mod';

const DJ = 'did:plc:dj';

const PROMOTER = 'did:plc:promoter';

/** An account whose PDS can't write to spaces, so the root writes for it. */
const LEGACY = 'did:plc:legacy';

const OUTSIDER = 'did:plc:outsider';

describe('BookingService', () => {
	let t: Awaited<ReturnType<typeof createTestServices>>;
	let bookableDj: ReturnType<typeof djNamed> | undefined;

	beforeEach(async () => {
		t = await createTestServices({ admins: [ADMIN], capable: [ADMIN, MOD, DJ, PROMOTER, OUTSIDER] });
		bookableDj = undefined;

		for (const sender of [PROMOTER, LEGACY]) await t.turnOn(sender, 'promoter');
	});
	afterEach(async () => {
		vi.restoreAllMocks();
		vi.useRealTimers();
		await t.audit.idle();
		await t.db.destroy();
	});

	/**
	 * `did` listed as the DJ `name`, taking inquiries, with their own space and `managers` in it as managers, none
	 * hidden.
	 */
	const djNamed = async (name: string, managers: string[] = [], did = DJ) => {
		const uri = await listedDj(t, ADMIN, did, { name });
		const space = await t.sharedSpaces.createDj(await t.viewer(did), did);

		for (const manager of managers)
			await t.sharedSpaces.addPerson(await t.viewer(ADMIN), space, { did: manager, role: 'manager' });

		return { uri, space };
	};

	/** DJ listed as Bookable: the same one however often a test asks. */
	const bookable = () => (bookableDj ??= djNamed('Bookable'));

	const open = async (actor = PROMOTER, performer?: string) =>
		t.bookings.start({
			actor: await t.viewer(actor),
			performerUri: performer ?? (await bookable()).uri,
			show: { title: 'Night' },
			message: 'Free?'
		});

	/** A thread with a DJ under their own name, whose name only the directory has. */
	const openWithDj = async () => open(PROMOTER, await listedDj(t, ADMIN, OUTSIDER, { name: 'Outsider' }));

	/** A booking space the root made elsewhere, with these members, that this server has no thread for yet. */
	const syncedSpace = async (members: string[]) => {
		const root = t.net.client(ROOT);

		const space = await root.createSpace({
			spaceType: SPACE_TYPE.booking,
			skey: TID.nextStr(),
			policy: memberSpacePolicy()
		});

		for (const did of members) await root.putMember({ space, did, read: true, write: true });

		return space;
	};

	/** Indexes a record `repo` wrote in `space`, as a sync of it would. */
	const synced = (space: string, repo: string, collection: string, value: BookingRecord) =>
		t.bookings.indexEvent({
			space,
			uri: spaceRecordUri(space, repo, collection, TID.nextStr()),
			repoDid: repo,
			collection,
			value
		});

	const titles = async (did: string) => (await t.notifications.list(did)).map((item) => item.title);

	it("refuses inquiries to a missing DJ or without a message, and threads it doesn't have", async () => {
		const promoter = await t.viewer(PROMOTER);
		const booked = await bookable();

		const ask = (uri: string, message: string) =>
			t.bookings.start({ actor: promoter, performerUri: uri, show: { title: 'x' }, message });

		await expect(ask(performerUri(ROOT, { kind: 'dj', did: 'did:plc:missing' }), 'hi')).rejects.toThrow(NotFoundError);
		await expect(ask(booked.uri, '   ')).rejects.toThrow('Write a message');

		const space = await ask(booked.uri, 'hi');
		await expect(t.bookings.message({ actor: promoter, space, text: '  ' })).rejects.toThrow('Write a message');
		await expect(
			t.bookings.message({ actor: promoter, space: bookingSpace(ROOT, 'gone'), text: 'hello?' })
		).rejects.toThrow(NotFoundError);
		expect(await t.bookings.bySkey('gone')).toBeNull();
	});

	it('takes an inquiry only from a promoter, opening nothing for anyone else', async () => {
		const booked = await bookable();
		const spacesBefore = t.net.spaces.size;
		await t.turnOn(OUTSIDER, 'performer');

		await expect(
			t.bookings.start({
				actor: await t.viewer(OUTSIDER),
				performerUri: booked.uri,
				show: { title: 'Night' },
				message: 'Free?'
			})
		).rejects.toThrow('Only promoters send inquiries. Turn on I put on shows in your profile first.');
		expect(await t.bookings.threadsFor(DJ)).toEqual([]);
		expect(t.net.spaces.size).toBe(spacesBefore);

		await t.turnOn(OUTSIDER, 'promoter');
		await t.bookings.start({
			actor: await t.viewer(OUTSIDER),
			performerUri: booked.uri,
			show: { title: 'Night' },
			message: 'Free?'
		});

		expect(await t.bookings.threadsFor(DJ)).toHaveLength(1);
	});

	it('writes for a promoter without spaces and names them on every record it writes for them', async () => {
		const space = await open(LEGACY);
		await t.bookings.setStatus({ actor: await t.viewer(LEGACY), space, status: 'cancelled', note: 'Plans changed' });

		const onBehalf = t.net
			.spaceRecordsIn(space, ROOT)
			.map((record) => record.value)
			.filter((value) => value.onBehalfOf === LEGACY);

		expect(onBehalf.map((value) => value.$type)).toEqual([COLLECTION.bookingInquiry, COLLECTION.bookingStatus]);

		const { thread, events } = await t.bookings.thread(await t.viewer(LEGACY), space);
		expect(thread).toMatchObject({ status: 'cancelled', promoter: { did: LEGACY }, lastAuthor: LEGACY });
		expect(events.map((event) => [event.kind, event.author.did, event.text])).toEqual([
			['inquiry', LEGACY, 'Free?'],
			['status', LEGACY, 'Plans changed']
		]);
	});

	it('names the language of what each side wrote, and none on records nobody wrote words in', async () => {
		const space = await open();
		const promoter = await t.viewer(PROMOTER);
		await t.bookings.message({ actor: await t.viewer(DJ), space, text: 'Free that night' });
		await t.bookings.setStatus({ actor: promoter, space, status: 'cancelled' });

		const langs = (repo: string) => t.net.spaceRecordsIn(space, repo).map(({ value }) => [value.$type, value.langs]);

		expect(langs(PROMOTER)).toEqual([
			[COLLECTION.bookingInquiry, ['en']],
			[COLLECTION.bookingStatus, undefined]
		]);
		expect(langs(DJ)).toEqual([[COLLECTION.bookingMessage, ['en']]]);
		// The root's record opening the thread says "Thread opened" itself.
		expect(langs(ROOT)).toEqual([[COLLECTION.bookingStatus, undefined]]);
	});

	it('opens a thread on the second read of an inquiry the directory failed on the first', async () => {
		const space = await syncedSpace([PROMOTER, DJ]);
		const booked = await bookable();

		const change = {
			space,
			uri: spaceRecordUri(space, PROMOTER, COLLECTION.bookingInquiry, TID.nextStr()),
			repoDid: PROMOTER,
			collection: COLLECTION.bookingInquiry,
			value: { performer: booked.uri, message: 'Free?', createdAt: new Date().toISOString() }
		};

		vi.spyOn(t.performerRegistry, 'answerers').mockRejectedValueOnce(new Error('directory offline'));
		await expect(t.bookings.indexEvent(change)).rejects.toThrow('directory offline');
		expect(await t.bookings.threadsFor(PROMOTER)).toEqual([]);

		await t.bookings.indexEvent(change);
		expect(await t.bookings.threadsFor(PROMOTER)).toMatchObject([{ space, promoter: { did: PROMOTER } }]);
	});

	it("opens a thread it hears of only from sync, ignoring records from anyone outside it, for a performer that's gone", async () => {
		const space = await syncedSpace([PROMOTER, DJ]);
		const createdAt = new Date().toISOString();

		await synced(space, OUTSIDER, COLLECTION.bookingInquiry, { performer: 'x', message: 'Let me in', createdAt });
		await synced(space, PROMOTER, 'app.bsky.feed.post', { text: 'Not a booking record', createdAt });
		await t.bookings.indexEvent({
			space,
			uri: 'not a record uri',
			repoDid: PROMOTER,
			collection: COLLECTION.bookingMessage,
			value: { text: 'Lost', createdAt }
		});
		expect(await t.bookings.threadsFor(PROMOTER)).toEqual([]);

		// An inquiry without a show, naming a performer nobody answers for here, so nobody joins for it.
		await synced(space, PROMOTER, COLLECTION.bookingInquiry, {
			performer: performerUri(ROOT, { kind: 'unclaimed', rkey: '3gone' }),
			message: 'Free?',
			createdAt
		});

		expect(await t.bookings.threadsFor(PROMOTER)).toMatchObject([
			{
				space,
				title: null,
				performer: null,
				promoter: { did: PROMOTER },
				participants: [{ did: PROMOTER, role: 'promoter' }],
				lastAuthor: PROMOTER
			}
		]);
		expect(await t.bookings.threadsFor(DJ)).toEqual([]);
		expect(await t.bookings.threadsFor(OUTSIDER)).toEqual([]);
	});

	it("drops a synced record while the space's members can't be read, and takes it on the next sync", async () => {
		const space = await syncedSpace([PROMOTER]);

		const inquiry = {
			performer: performerUri(ROOT, { kind: 'unclaimed', rkey: '3gone' }),
			message: 'Free?',
			createdAt: new Date().toISOString()
		};

		vi.spyOn(FakeRootClient.prototype, 'listMembers').mockRejectedValueOnce(new XRPCError(502, 'UpstreamFailure'));

		await synced(space, PROMOTER, COLLECTION.bookingInquiry, inquiry);
		expect(await t.bookings.threadsFor(PROMOTER)).toEqual([]);

		await synced(space, PROMOTER, COLLECTION.bookingInquiry, inquiry);
		expect((await t.bookings.threadsFor(PROMOTER)).map((thread) => thread.space)).toEqual([space]);
	});

	it('lists threads without who they are with while the directory is down', async () => {
		await openWithDj();
		vi.spyOn(t.directory, 'query').mockRejectedValue(new HappyViewError(503, 'down'));

		const [thread] = await t.bookings.threadsFor(PROMOTER);

		expect(thread.performer).toBeNull();
	});

	it('lists threads from the index with who they are with to follow', async () => {
		const space = await open();
		await open();
		await openWithDj();
		const { threads, performerCount, performers } = await t.bookings.listFor(PROMOTER);

		expect(threads.map((thread) => thread.performer)).toEqual([null, null, null]);
		expect(performerCount).toBe(2);
		expect((await performers)?.get(space)?.name).toBe('Bookable');
	});

	it('says who threads are with is unknown while the directory is down', async () => {
		await openWithDj();
		vi.spyOn(t.directory, 'query').mockRejectedValue(new HappyViewError(503, 'down'));

		await expect((await t.bookings.listFor(PROMOTER)).performers).resolves.toBeNull();
	});

	it("opens a thread without waiting on the directory, and says when it can't name who it's with", async () => {
		const space = await openWithDj();
		const viewer = await t.viewer(PROMOTER);

		expect(await (await t.bookings.openThread(viewer, space)).performer).toMatchObject({ name: 'Outsider' });

		vi.spyOn(t.directory, 'query').mockRejectedValue(new HappyViewError(503, 'down'));
		const { thread, events, performer } = await t.bookings.openThread(viewer, space);

		expect(thread.performer).toBeNull();
		expect(events).toHaveLength(1);
		await expect(performer).resolves.toBeNull();
	});

	it('tells an inquiry someone withdrew from a booking someone cancelled', async () => {
		const withdrawn = await open();
		const called = await open();
		const dj = await t.viewer(DJ);
		const promoter = await t.viewer(PROMOTER);

		await t.bookings.setStatus({ actor: promoter, space: withdrawn, status: 'cancelled' });
		await t.bookings.setStatus({ actor: dj, space: called, status: 'confirmed' });
		await t.bookings.setStatus({ actor: promoter, space: called, status: 'cancelled' });

		const { threads } = await t.bookings.listFor(PROMOTER);

		expect(Object.fromEntries(threads.map((thread) => [thread.space, thread.withdrawn]))).toEqual({
			[withdrawn]: true,
			[called]: false
		});
	});

	it("still tells the promoter the DJ wrote when the directory can't name them", async () => {
		const space = await openWithDj();
		vi.spyOn(t.directory, 'query').mockRejectedValue(new HappyViewError(503, 'down'));

		await t.bookings.message({ actor: await t.viewer(OUTSIDER), space, text: 'Yes' });

		expect(await titles(PROMOTER)).toEqual(['The DJ sent a message']);
	});

	it('takes a reply as the last word over a message dated ahead of it', async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime('2026-11-08T12:00:00.000Z');
		const space = await open();
		await synced(space, DJ, COLLECTION.bookingMessage, { text: 'See you', createdAt: '2027-11-08T12:00:00.000Z' });
		vi.setSystemTime('2026-11-08T12:01:00.000Z');

		await t.bookings.message({ actor: await t.viewer(PROMOTER), space, text: 'Great' });

		const { thread, events } = await t.bookings.thread(await t.viewer(PROMOTER), space);
		expect(bookingGroup(thread, PROMOTER)).toBe('active');
		expect(events.map((event) => event.text)).toEqual(['Free?', 'See you', 'Great']);
	});

	it('keeps a synced status record that names no status without changing the thread or telling anyone', async () => {
		const space = await open();
		const before = await titles(PROMOTER);

		await synced(space, DJ, COLLECTION.bookingStatus, { createdAt: new Date().toISOString() });

		expect((await t.bookings.thread(await t.viewer(PROMOTER), space)).thread).toMatchObject({
			status: 'open',
			lastAuthor: DJ
		});
		expect(await titles(PROMOTER)).toEqual(before);
	});

	it('forgets a thread whose space is gone, with its records', async () => {
		const space = await open();
		const promoter = await t.viewer(PROMOTER);
		const { thread } = await t.bookings.thread(promoter, space);

		await t.bookings.forget(space);

		expect(await t.bookings.bySkey(thread.skey)).toBeNull();
		expect(await t.bookings.threadsFor(PROMOTER)).toEqual([]);
		await expect(t.bookings.thread(promoter, space)).rejects.toThrow(NotFoundError);
		expect(await t.db.selectFrom('bookingEvent').where('spaceUri', '=', space).selectAll().execute()).toEqual([]);
	});

	describe('a thread whose messages sync deleted', () => {
		it('waits on nobody, with no last author, once every message in it is gone', async () => {
			// Arrange
			const space = await open();
			expect(await t.bookings.waitingOn(DJ)).toBe(1);

			const project = createProjections({
				core: t.core,
				audit: t.audit,
				requests: t.requests,
				staff: t.staff,
				flags: t.flags,
				bookings: t.bookings,
				epks: t.epks,
				sharedSpaces: t.sharedSpaces,
				listings: t.listings
			});

			// Act: the promoter deletes their inquiry, the one record in it anyone but the root wrote.
			for (const { uri } of t.net.spaceRecordsIn(space, PROMOTER)) {
				const { collection, rkey } = parseSpaceRecordUri(uri)!;
				await project({ kind: 'delete', space, repoDid: PROMOTER, collection, rkey, uri });
			}

			// Assert
			expect(await t.bookings.waitingOn(DJ)).toBe(0);
			expect(await t.bookings.threadsFor(DJ)).toEqual([expect.objectContaining({ space, lastAuthor: null })]);
		});
	});

	describe('status records from sync', () => {
		const statusRecord = (space: string, repo: string, status: string, createdAt = new Date().toISOString()) =>
			synced(space, repo, COLLECTION.bookingStatus, { status, createdAt });

		const threadOf = async (space: string) => t.bookings.thread(await t.viewer(PROMOTER), space);

		const statusOf = async (space: string) => (await threadOf(space)).thread.status;

		const statusEvents = async (space: string) =>
			(await threadOf(space)).events.filter((event) => event.status).map((event) => event.status);

		it("won't let either side's client reopen or change a settled thread", async () => {
			const space = await open();
			await t.bookings.setStatus({ actor: await t.viewer(DJ), space, status: 'declined' });
			const before = await titles(DJ);

			for (const status of ['open', 'negotiating', 'confirmed', 'cancelled']) {
				await statusRecord(space, PROMOTER, status);
				await statusRecord(space, DJ, status);
			}

			expect(await statusOf(space)).toBe('declined');
			expect(await statusEvents(space)).toEqual(['declined']);
			expect(await titles(DJ)).toEqual(before);
		});

		it('takes only the moves a side has, as a direct change would', async () => {
			const space = await open();

			await statusRecord(space, PROMOTER, 'negotiating');
			await statusRecord(space, PROMOTER, 'declined');
			await statusRecord(space, DJ, 'cancelled');
			await statusRecord(space, DJ, 'booked');
			expect(await statusOf(space)).toBe('open');

			await statusRecord(space, DJ, 'negotiating');
			expect(await statusOf(space)).toBe('negotiating');
			await statusRecord(space, DJ, 'negotiating');
			expect(await statusEvents(space)).toEqual(['negotiating']);
		});

		it("doesn't take a manager's refused record as their answer to an inquiry", async () => {
			const space = await open();

			await statusRecord(space, PROMOTER, 'confirmed');
			await statusRecord(space, DJ, 'cancelled');

			expect(await statusOf(space)).toBe('open');
		});

		it("doesn't let a promoter's record pass as one the root wrote for a manager", async () => {
			const space = await open();

			await synced(space, PROMOTER, COLLECTION.bookingStatus, {
				status: 'declined',
				onBehalfOf: DJ,
				createdAt: new Date().toISOString()
			});

			expect(await statusOf(space)).toBe('open');
		});

		it("doesn't count a refused record as a thread's last word or its latest activity", async () => {
			const space = await open();
			const { thread } = await threadOf(space);

			await statusRecord(space, DJ, 'cancelled', new Date(Date.now() + 1000).toISOString());

			expect((await threadOf(space)).thread).toMatchObject({
				lastAuthor: thread.lastAuthor,
				lastActivityAt: thread.lastActivityAt
			});
		});

		it("keeps a record's first version, however it's rewritten", async () => {
			const space = await open();
			const uri = spaceRecordUri(space, DJ, COLLECTION.bookingStatus, TID.nextStr());
			const createdAt = new Date().toISOString();

			const write = (status: string) =>
				t.bookings.indexEvent({
					space,
					uri,
					repoDid: DJ,
					collection: COLLECTION.bookingStatus,
					value: { status, createdAt }
				});

			await write('negotiating');
			await write('declined');

			expect(await statusOf(space)).toBe('negotiating');
			expect(await statusEvents(space)).toEqual(['negotiating']);
		});

		it('takes a change once, however often a sync reads it', async () => {
			const space = await open();
			const uri = spaceRecordUri(space, DJ, COLLECTION.bookingStatus, TID.nextStr());
			const value = { status: 'negotiating', createdAt: new Date().toISOString() };
			const change = { space, uri, repoDid: DJ, collection: COLLECTION.bookingStatus, value };

			await t.bookings.indexEvent(change);
			await t.bookings.indexEvent(change);
			await statusRecord(space, PROMOTER, 'confirmed');
			await t.bookings.indexEvent(change);

			expect(await statusOf(space)).toBe('confirmed');
			expect(await statusEvents(space)).toEqual(['negotiating', 'confirmed']);
		});

		it("isn't wedged by a record dated in the future", async () => {
			const space = await open();

			await synced(space, DJ, COLLECTION.bookingMessage, { text: 'Later', createdAt: '2099-01-01T00:00:00.000Z' });
			await t.bookings.setStatus({ actor: await t.viewer(DJ), space, status: 'negotiating' });
			await statusRecord(space, DJ, 'confirmed', '2099-01-02T00:00:00.000Z');
			await t.bookings.setStatus({ actor: await t.viewer(PROMOTER), space, status: 'cancelled' });

			const { thread } = await threadOf(space);
			expect(thread.status).toBe('cancelled');
			expect(thread.lastActivityAt <= new Date().toISOString()).toBe(true);
		});

		it('applies a status that reaches it before the inquiry opening its thread', async () => {
			const space = await syncedSpace([PROMOTER, DJ]);
			const booked = await bookable();

			await statusRecord(space, DJ, 'declined', '2026-10-02T00:00:00.000Z');
			expect(await t.bookings.bySkey(parseSpaceUri(space)?.skey ?? '')).toBeNull();

			await synced(space, PROMOTER, COLLECTION.bookingInquiry, {
				performer: booked.uri,
				show: { title: 'Night' },
				message: 'Free?',
				createdAt: '2026-10-01T00:00:00.000Z'
			});

			expect((await threadOf(space)).thread).toMatchObject({
				status: 'declined',
				lastActivityAt: '2026-10-02T00:00:00.000Z'
			});
		});

		it('goes by date between rivals that wait for the same thing', async () => {
			const space = await syncedSpace([PROMOTER, DJ]);
			const booked = await bookable();

			await statusRecord(space, PROMOTER, 'cancelled', '2026-10-03T00:00:00.000Z');
			await statusRecord(space, DJ, 'declined', '2026-10-02T00:00:00.000Z');
			await synced(space, PROMOTER, COLLECTION.bookingInquiry, {
				performer: booked.uri,
				show: { title: 'Night' },
				message: 'Free?',
				createdAt: '2026-10-01T00:00:00.000Z'
			});

			expect(await statusOf(space)).toBe('declined');
		});

		it('leaves a thread settled by a record read while another was being applied', async () => {
			const space = await open();
			const builder = t.db.transaction();
			const execute = builder.execute.bind(builder);

			vi.spyOn(builder, 'execute').mockImplementation(async (run) => {
				await statusRecord(space, PROMOTER, 'cancelled', new Date(Date.now() - 1000).toISOString());

				return execute(run);
			});
			vi.spyOn(t.db, 'transaction').mockReturnValueOnce(builder);

			await statusRecord(space, DJ, 'declined');

			expect(await statusOf(space)).toBe('cancelled');
			expect(await statusEvents(space)).toEqual(['cancelled']);
		});

		it("lets the root's opening record name the performer, even read after the inquiry", async () => {
			const space = await syncedSpace([PROMOTER, DJ]);
			const named = await bookable();

			const real = await djNamed('Real', [], OUTSIDER);

			await synced(space, PROMOTER, COLLECTION.bookingInquiry, {
				performer: named.uri,
				show: { title: 'Night' },
				message: 'Free?',
				createdAt: '2026-10-01T00:00:00.000Z'
			});
			await synced(space, ROOT, COLLECTION.bookingStatus, {
				status: 'open',
				performer: real.uri,
				promoter: PROMOTER,
				createdAt: '2026-10-01T00:00:00.000Z'
			});

			expect((await threadOf(space)).thread.performer?.uri).toBe(real.uri);
		});

		it("keeps a status the root wrote for someone off their list of held records when it didn't count", async () => {
			const space = await open(LEGACY);

			await synced(space, ROOT, COLLECTION.bookingStatus, {
				status: 'negotiating',
				onBehalfOf: LEGACY,
				createdAt: new Date().toISOString()
			});

			const held = await t.heldRecords.list(await t.viewer(LEGACY));
			expect(held.map((record) => record.title)).toEqual(['Inquiry in Night']);
		});

		it("applies a promoter's confirmation that reaches it before the reply allowing it, and says so once", async () => {
			const space = await open();
			const replied = new Date();
			const confirmed = new Date(replied.getTime() + 1000);

			await statusRecord(space, PROMOTER, 'confirmed', confirmed.toISOString());
			expect(await statusOf(space)).toBe('open');

			await synced(space, DJ, COLLECTION.bookingMessage, { text: 'Yes', createdAt: replied.toISOString() });

			expect(await statusOf(space)).toBe('confirmed');
			expect((await titles(DJ)).filter((title) => title.includes('confirmed'))).toHaveLength(1);
		});

		it('never applies a waiting record from a manager who has left', async () => {
			const booked = await djNamed('Bookable', [OUTSIDER]);

			const space = await t.bookings.start({
				actor: await t.viewer(PROMOTER),
				performerUri: booked.uri,
				show: { title: 'Night' },
				message: 'Free?'
			});

			await statusRecord(space, DJ, 'cancelled');
			await t.db.deleteFrom('bookingParticipant').where('spaceUri', '=', space).where('did', '=', DJ).execute();
			await t.bookings.setStatus({ actor: await t.viewer(OUTSIDER), space, status: 'confirmed' });

			expect(await statusOf(space)).toBe('confirmed');
		});

		it('tells the side that lost a race, and logs it as denied', async () => {
			const space = await open();

			const [dj, promoter] = await Promise.all([t.viewer(DJ), t.viewer(PROMOTER)]);

			const results = await Promise.allSettled([
				t.bookings.setStatus({ actor: dj, space, status: 'declined' }),
				t.bookings.setStatus({ actor: promoter, space, status: 'cancelled' })
			]);

			await t.audit.idle();
			const entries = await t.audit.list({ action: 'booking.status' });

			expect(results.map((result) => result.status).toSorted()).toEqual(['fulfilled', 'rejected']);
			expect(entries.map((entry) => entry.outcome).toSorted()).toEqual(['denied', 'success']);
		});

		it('reaches the same status from any order a sync reads a valid thread in', async () => {
			const booked = await bookable();

			/** A thread's status records as the sides could make them, each picked from what's open to it then. */
			const history = (picks: number[]) => {
				const moves: { role: BookingRole; status: string }[] = [];

				for (const pick of picks) {
					const status = moves.at(-1)?.status ?? 'open';

					const options = (['performer', 'promoter'] as const).flatMap((role) =>
						bookingActions(role, status, true).map((action) => ({ role, status: action.status }))
					);

					if (options.length === 0) break;
					moves.push(options[pick % options.length]);
				}

				return moves;
			};

			const arrival = fc.array(fc.nat(), { maxLength: 4 }).chain((picks) => {
				const moves = history(picks);
				const records = [...Array(moves.length + 2).keys()];

				return fc.record({
					moves: fc.constant(moves),
					order: fc.shuffledSubarray(records, { minLength: records.length })
				});
			});

			await fc.assert(
				fc.asyncProperty(arrival, async ({ moves, order }) => {
					const space = await syncedSpace([PROMOTER, DJ]);
					const at = (step: number) => new Date(Date.UTC(2026, 9, 1) + step * 1000).toISOString();

					const records: (() => Promise<void>)[] = [
						() =>
							synced(space, PROMOTER, COLLECTION.bookingInquiry, {
								performer: booked.uri,
								show: { title: 'Night' },
								message: 'Free?',
								createdAt: at(0)
							}),
						() => synced(space, DJ, COLLECTION.bookingMessage, { text: 'Hi', createdAt: at(1) }),
						...moves.map(
							({ role, status }, step) =>
								() =>
									statusRecord(space, role === 'performer' ? DJ : PROMOTER, status, at(step + 2))
						)
					];

					for (const index of order) await records[index]();

					expect(await statusOf(space)).toBe(moves.at(-1)?.status ?? 'open');
				}),
				{ numRuns: 25 }
			);
		});
	});

	it('runs a booking thread between a promoter and a DJ', async () => {
		await t.staff.grant(await t.viewer(ADMIN), MOD, 'moderator');

		const booked = await djNamed('Bookable', [OUTSIDER]);
		const promoter = await t.viewer(PROMOTER);

		// The DJ and their manager still can't ask the DJ, even once they promote.
		for (const own of [DJ, OUTSIDER]) {
			await t.turnOn(own, 'promoter');
			await expect(
				t.bookings.start({ actor: await t.viewer(own), performerUri: booked.uri, show: { title: 'x' }, message: 'hi' })
			).rejects.toThrow("You can't send an inquiry to yourself");
		}

		const space = await t.bookings.start({
			actor: promoter,
			performerUri: booked.uri,
			show: { title: 'Night' },
			message: 'Free?'
		});

		await t.bookings.message({ actor: await t.viewer(DJ), space, text: 'Yes' });
		await t.bookings.setStatus({ actor: promoter, space, status: 'confirmed', note: 'Booked' });
		await expect(t.bookings.setStatus({ actor: promoter, space, status: 'bogus' })).rejects.toThrow(/Unknown/);
		await expect(t.bookings.message({ actor: await t.viewer(MOD), space, text: 'peek' })).rejects.toBeInstanceOf(
			ForbiddenError
		);
		const { thread, events } = await t.bookings.thread(promoter, space);
		expect(thread).toMatchObject({ status: 'confirmed', title: 'Night', performer: { kind: 'dj', name: 'Bookable' } });
		expect(events.map((e) => e.kind)).toEqual(['inquiry', 'message', 'status']);
		expect((await t.bookings.threadsFor(DJ)).length).toBe(1);
		expect(await t.bookings.bySkey(thread.skey)).toBe(space);
		const auditDetails = (await t.audit.list({ action: 'booking.message' }))[0].details;
		expect(auditDetails).not.toContain('Yes');
	});

	it("tells the rest of a booking thread what happened in it, once, without saying who on the DJ's side wrote", async () => {
		const booked = await djNamed('Bookable', [LEGACY]);

		const promoter = await t.viewer(PROMOTER);

		const space = await t.bookings.start({
			actor: promoter,
			performerUri: booked.uri,
			show: { title: 'Night' },
			message: 'Free?'
		});

		expect(await titles(DJ)).toEqual(['New booking inquiry for Bookable']);
		expect(await titles(LEGACY)).toEqual(['New booking inquiry for Bookable']);
		expect(await titles(PROMOTER)).toEqual([]);

		await t.bookings.message({ actor: await t.viewer(DJ), space, text: 'Yes' });
		// Without spaces, the root writes for them, and the thread still hears it from the DJ.
		await t.bookings.message({ actor: await t.viewer(LEGACY), space, text: 'Also yes' });
		await t.bookings.setStatus({ actor: promoter, space, status: 'confirmed' });

		expect(await titles(PROMOTER)).toEqual(['Bookable sent a message', 'Bookable sent a message']);
		expect(await titles(DJ)).toEqual([
			'The promoter marked the booking confirmed',
			'Bookable sent a message',
			'New booking inquiry for Bookable'
		]);
		expect(await titles(LEGACY)).toEqual([
			'The promoter marked the booking confirmed',
			'Bookable sent a message',
			'New booking inquiry for Bookable'
		]);

		const [item] = await t.notifications.list(PROMOTER);
		expect(item).toMatchObject({
			topic: 'bookings',
			body: 'Night',
			href: `/dashboard/bookings/${space.split('/').at(-1)}`
		});

		// Nothing kept says which of the DJ's people wrote, or what anyone wrote.
		const stored = await t.db.selectFrom('notification').select('data').execute();
		expect(stored.map((row) => row.data).join()).not.toMatch(/did:|Yes|Free/);

		// Indexing a record again, as a sync does, tells nobody twice, and an old one tells nobody at all.
		const [message] = t.net.spaceRecordsIn(space, DJ);
		await t.bookings.indexEvent({
			space,
			uri: message.uri,
			repoDid: DJ,
			collection: COLLECTION.bookingMessage,
			value: { text: 'Yes', createdAt: new Date().toISOString() }
		});
		await t.bookings.indexEvent({
			space,
			uri: `${space}/${DJ}/${COLLECTION.bookingMessage}/3mold`,
			repoDid: DJ,
			collection: COLLECTION.bookingMessage,
			value: { text: 'Back then', createdAt: '2026-01-01T00:00:00.000Z' }
		});
		expect(await titles(PROMOTER)).toHaveLength(2);

		// The inbox is a courtesy: when it fails, the message still goes.
		await t.db.schema.dropTable('notification').execute();
		await t.bookings.message({ actor: promoter, space, text: 'See you there' });
		expect((await t.bookings.thread(promoter, space)).events.at(-1)?.text).toBe('See you there');
	});

	it('links a thread to the planner show it started from, for the promoter only, and to the show announced from it', async () => {
		const booked = { uri: await listedDj(t, ADMIN, DJ, { name: 'Neon' }) };
		const promoter = await t.viewer(PROMOTER);
		const dj = await t.viewer(DJ);
		const planned = await t.planner.saveShow(promoter, { details: { title: 'Night' }, lineup: [] });

		const space = await t.bookings.start({
			actor: promoter,
			performerUri: booked.uri,
			show: { title: 'Night' },
			message: 'Free?',
			plannerShow: planned
		});

		const skey = space.split('/').at(-1)!;
		await t.bookings.message({ actor: dj, space, text: 'Yes' });
		await t.bookings.setStatus({ actor: promoter, space, status: 'confirmed' });

		expect((await t.bookings.thread(promoter, space)).links).toEqual({ plannerShow: planned, announcedShow: null });
		expect((await t.bookings.thread(dj, space)).links).toEqual({ plannerShow: null, announcedShow: null });
		expect(await t.bookings.fromPlannerShow(promoter, planned)).toEqual({ [booked.uri]: skey });
		expect(await t.bookings.fromPlannerShow(promoter, 'other')).toEqual({});
		expect(await t.bookings.fromPlannerShow(dj, planned)).toEqual({});

		const show = `at://${DJ}/${COLLECTION.show}/3kshow`;
		const before = await t.bookings.thread(promoter, space);
		const told = await titles(PROMOTER);

		// Only the DJ notes a show of their own, for the performer the booking is with.
		for (const refused of [
			{ actor: promoter, skey, performerUri: booked.uri, show },
			{ actor: dj, skey, performerUri: booked.uri, show: `at://${OUTSIDER}/${COLLECTION.show}/3kshow` },
			{ actor: dj, skey, performerUri: booked.uri, show: `at://${DJ}/${COLLECTION.bookingStatus}/3kshow` },
			{ actor: dj, skey, performerUri: `${booked.uri}x`, show }
		])
			await expect(t.bookings.announced(refused)).rejects.toBeInstanceOf(ForbiddenError);
		await expect(
			t.bookings.announced({ actor: dj, skey: 'missing', performerUri: booked.uri, show })
		).rejects.toBeInstanceOf(NotFoundError);

		// A participant's own record can't name the show either: only the root's counts.
		await synced(space, DJ, COLLECTION.bookingStatus, {
			status: 'confirmed',
			announcedShow: show,
			createdAt: new Date().toISOString()
		});
		expect((await t.bookings.thread(promoter, space)).links.announcedShow).toBeNull();

		await t.bookings.announced({ actor: dj, skey, performerUri: booked.uri, show });
		const after = await t.bookings.thread(promoter, space);

		// It stays confirmed, out of the timeline, and tells nobody.
		expect(after.links).toEqual({ plannerShow: planned, announcedShow: { did: DJ, rkey: '3kshow' } });
		expect(after.thread.status).toBe('confirmed');
		expect(after.events).toEqual(before.events);
		expect(await titles(PROMOTER)).toEqual(told);
		expect(t.net.spaceRecordsIn(space, ROOT).map((record) => record.value)).toContainEqual(
			expect.objectContaining({ status: 'confirmed', announcedShow: show })
		);

		// A promoter who rewrites their inquiry to name a planner show that isn't theirs gets no link back.
		const [inquiry] = t.net.spaceRecordsIn(space, PROMOTER);
		await t.bookings.indexEvent({
			space,
			uri: inquiry.uri,
			repoDid: PROMOTER,
			collection: COLLECTION.bookingInquiry,
			value: {
				performer: booked.uri,
				show: { title: 'Night' },
				message: 'Free?',
				plannerShow: `at:space/${OUTSIDER}/${SPACE_TYPE.planner}/self/${OUTSIDER}/${COLLECTION.plannerShow}/${planned}`,
				createdAt: new Date().toISOString()
			}
		});
		expect((await t.bookings.thread(promoter, space)).links.plannerShow).toBeNull();
	});

	it('lets each side of a booking make only its own status changes', async () => {
		const booked = await djNamed('Turns');

		const promoter = await t.viewer(PROMOTER);
		const dj = await t.viewer(DJ);

		const inquire = () =>
			t.bookings.start({ actor: promoter, performerUri: booked.uri, show: { title: 'x' }, message: 'hi' });

		const status = async (space: string) => (await t.bookings.thread(promoter, space)).thread.status;
		const space = await inquire();

		// The promoter can't decline their own inquiry, or confirm one nobody has answered.
		await expect(t.bookings.setStatus({ actor: promoter, space, status: 'declined' })).rejects.toThrow(
			"You can't mark this booking declined while it's open"
		);
		await expect(t.bookings.setStatus({ actor: promoter, space, status: 'confirmed' })).rejects.toMatchObject({
			status: 409
		});
		await expect(t.bookings.setStatus({ actor: dj, space, status: 'open' })).rejects.toThrow(
			'This booking is already open'
		);
		expect((await t.audit.list({ action: 'booking.status' })).map((entry) => entry.outcome)).toEqual([
			'denied',
			'denied',
			'denied'
		]);

		await t.bookings.setStatus({ actor: dj, space, status: 'negotiating' });
		await t.bookings.setStatus({ actor: promoter, space, status: 'confirmed' });
		// Once it's booked, either side can only call it off, and nothing reopens it.
		await expect(t.bookings.setStatus({ actor: dj, space, status: 'declined' })).rejects.toThrow(/declined while/);
		await t.bookings.setStatus({ actor: dj, space, status: 'cancelled' });
		await expect(t.bookings.setStatus({ actor: promoter, space, status: 'confirmed' })).rejects.toThrow(
			/confirmed while it's cancelled/
		);
		expect(await status(space)).toBe('cancelled');

		const withdrawn = await inquire();
		await t.bookings.setStatus({ actor: promoter, space: withdrawn, status: 'cancelled' });
		expect(await status(withdrawn)).toBe('cancelled');

		const declined = await inquire();
		await t.bookings.setStatus({ actor: dj, space: declined, status: 'declined' });
		await expect(t.bookings.setStatus({ actor: dj, space: declined, status: 'negotiating' })).rejects.toThrow(
			/negotiating while it's declined/
		);
	});

	it('leaves no thread behind when the inquiry write fails, and asks the promoter to send it again', async () => {
		const booked = await djNamed('Bookable');

		t.net.failWrites(PROMOTER);

		await expect(
			t.bookings.start({
				actor: await t.viewer(PROMOTER),
				performerUri: booked.uri,
				show: { title: 'Night' },
				message: 'Free?'
			})
		).rejects.toMatchObject({
			name: 'UserError',
			status: 503,
			message: "Couldn't send your inquiry. Try again in a minute."
		});

		expect(await t.bookings.threadsFor(PROMOTER)).toEqual([]);
		expect(await t.bookings.threadsFor(DJ)).toEqual([]);
		expect([...t.net.spaces.keys()].filter((space) => space.includes(SPACE_TYPE.booking))).toEqual([]);
	});

	it("still asks the promoter to send the inquiry again when its space can't be deleted", async () => {
		const booked = await djNamed('Bookable');

		t.net.failWrites(PROMOTER);
		vi.spyOn(FakeRootClient.prototype, 'deleteSpace').mockRejectedValueOnce(new Error('PDS unreachable'));

		await expect(
			t.bookings.start({
				actor: await t.viewer(PROMOTER),
				performerUri: booked.uri,
				show: { title: 'Night' },
				message: 'Free?'
			})
		).rejects.toMatchObject({ status: 503, message: "Couldn't send your inquiry. Try again in a minute." });

		expect(await t.bookings.threadsFor(PROMOTER)).toEqual([]);
		expect(await t.bookings.threadsFor(DJ)).toEqual([]);
	});

	it("asks the promoter to send the inquiry again when the thread's space can't be made", async () => {
		const booked = await djNamed('Bookable');

		// The root's next write is the space, once the audit copies of starting the DJ's space are in.
		await t.audit.idle();
		t.net.failWrites(ROOT);

		await expect(
			t.bookings.start({
				actor: await t.viewer(PROMOTER),
				performerUri: booked.uri,
				show: { title: 'Night' },
				message: 'Free?'
			})
		).rejects.toMatchObject({ status: 503, message: "Couldn't send your inquiry. Try again in a minute." });

		expect(await t.bookings.threadsFor(PROMOTER)).toEqual([]);
	});

	it("keeps the error of a failed start that isn't the PDS's", async () => {
		const booked = await djNamed('Bookable');

		const start = async () =>
			t.bookings.start({
				actor: await t.viewer(PROMOTER),
				performerUri: booked.uri,
				show: { title: 'Night' },
				message: 'Free?'
			});

		vi.spyOn(FakeRootClient.prototype, 'createSpace').mockRejectedValueOnce(new Error('broken space'));
		await expect(start()).rejects.toThrow('broken space');

		vi.spyOn(FakeRootClient.prototype, 'putMember').mockRejectedValueOnce(new Error('broken member'));
		await expect(start()).rejects.toThrow('broken member');
		expect(await t.bookings.threadsFor(PROMOTER)).toEqual([]);
	});

	it('opens no thread for an inquiry that fails its lexicon', async () => {
		const booked = await djNamed('Bookable');

		// The form takes up to 20,000 characters; the inquiry record holds 2,000 graphemes.
		await expect(
			t.bookings.start({
				actor: await t.viewer(PROMOTER),
				performerUri: booked.uri,
				show: { title: 'Night' },
				message: 'a'.repeat(2001)
			})
		).rejects.toBeInstanceOf(RecordValidationError);

		expect(await t.bookings.threadsFor(DJ)).toEqual([]);
		expect([...t.net.spaces.keys()].filter((space) => space.includes(SPACE_TYPE.booking))).toEqual([]);
	});

	describe("a thread's promoter after a sync", () => {
		/** A booking thread the promoter opened with a DJ, and the inquiry of OUTSIDER, their manager, written into it. */
		const threadWithManagerInquiry = async (booked: { uri: string }, named = booked.uri) => {
			const space = await t.bookings.start({
				actor: await t.viewer(PROMOTER),
				performerUri: booked.uri,
				show: { title: 'Night' },
				message: 'Free?'
			});

			await t.net.client(OUTSIDER).createSpaceRecord({
				space,
				collection: COLLECTION.bookingInquiry,
				record: {
					$type: COLLECTION.bookingInquiry,
					performer: named,
					show: { title: 'Mine now' },
					message: 'Hi',
					createdAt: new Date().toISOString()
				}
			});

			return space;
		};

		/** Indexes the thread again from nothing, as a fresh sync does, reading the repos in `order`. */
		const reindex = async (space: string, order: string[]) => {
			await t.bookings.forget(space);

			for (const did of order) {
				for (const record of t.net.spaceRecordsIn(space, did)) {
					await t.bookings.indexEvent({
						space,
						uri: record.uri,
						repoDid: did,
						collection: record.uri.split('/').at(-2)!,
						// SAFETY: every record in a booking space here is an inquiry, message or status that start() or this
						// test wrote, each a subset of BookingRecord.
						value: record.value as BookingRecord
					});
				}
			}
		};

		/** Takes the promoter out of the root's opening record, as on a thread opened before the record named one. */
		const openedBeforePromoters = (space: string) => {
			for (const [key, stored] of t.net.spaceRecords) {
				if (key.startsWith(`${space}|${ROOT}|${COLLECTION.bookingStatus}|`)) delete stored.value.promoter;
			}
		};

		const members = (space: string) => [...(t.net.spaces.get(space)?.members.keys() ?? [])].sort();

		it("keeps the promoter in their thread when a sync indexes a manager's inquiry first", async () => {
			const booked = await djNamed('Bookable', [OUTSIDER]);

			const space = await threadWithManagerInquiry(booked);
			await reindex(space, [OUTSIDER, PROMOTER, ROOT]);
			await t.sharedSpaces.removePerson(await t.viewer(ADMIN), booked.space, OUTSIDER);

			const [thread] = await t.bookings.threadsFor(PROMOTER);
			expect(thread).toMatchObject({ promoter: { did: PROMOTER }, title: 'Night' });
			expect(members(space)).toEqual([DJ, PROMOTER]);
		});

		it("keeps the promoter when a manager's inquiry names another DJ", async () => {
			const booked = await djNamed('Bookable', [OUTSIDER]);

			const elsewhere = await djNamed('Elsewhere', [], MOD);

			const space = await threadWithManagerInquiry(booked, elsewhere.uri);
			await reindex(space, [OUTSIDER, PROMOTER, ROOT]);

			const [thread] = await t.bookings.threadsFor(PROMOTER);
			expect(thread).toMatchObject({ promoter: { did: PROMOTER }, title: 'Night', performer: { uri: booked.uri } });
		});

		it('opens the thread from its promoter even once they answer for the DJ too', async () => {
			const booked = await djNamed('Bookable');

			const space = await t.bookings.start({
				actor: await t.viewer(PROMOTER),
				performerUri: booked.uri,
				show: { title: 'Night' },
				message: 'Free?'
			});

			await t.sharedSpaces.addPerson(await t.viewer(ADMIN), booked.space, { did: PROMOTER, role: 'manager' });
			await reindex(space, [PROMOTER, ROOT]);

			const [thread] = await t.bookings.threadsFor(DJ);
			expect(thread).toMatchObject({ promoter: { did: PROMOTER }, title: 'Night' });
		});

		it('goes by who answers for the DJ for a thread whose opening record names no promoter', async () => {
			const booked = await djNamed('Bookable', [OUTSIDER]);

			const space = await threadWithManagerInquiry(booked);
			openedBeforePromoters(space);
			await reindex(space, [OUTSIDER, PROMOTER, ROOT]);

			const [thread] = await t.bookings.threadsFor(PROMOTER);
			expect(thread).toMatchObject({ promoter: { did: PROMOTER }, title: 'Night' });
		});

		it("goes by who answers for the DJ when the root's repo can't be read", async () => {
			const booked = await djNamed('Bookable', [OUTSIDER]);

			const space = await threadWithManagerInquiry(booked);
			vi.spyOn(FakeRootClient.prototype, 'listSpaceRecords').mockRejectedValueOnce(new Error('PDS unreachable'));
			await reindex(space, [OUTSIDER, PROMOTER, ROOT]);

			const [thread] = await t.bookings.threadsFor(PROMOTER);
			expect(thread).toMatchObject({ promoter: { did: PROMOTER }, title: 'Night' });
		});

		it("skips the root's status records that don't fit their lexicon when looking for the opening one", async () => {
			const booked = await djNamed('Bookable', [OUTSIDER]);

			const elsewhere = await djNamed('Elsewhere', [], MOD);

			const space = await threadWithManagerInquiry(booked, elsewhere.uri);

			await t.net.client(ROOT).createSpaceRecord({
				space,
				collection: COLLECTION.bookingStatus,
				record: { $type: COLLECTION.bookingStatus, status: 42 }
			});
			await reindex(space, [OUTSIDER, PROMOTER]);

			const [thread] = await t.bookings.threadsFor(PROMOTER);
			expect(thread).toMatchObject({ promoter: { did: PROMOTER }, title: 'Night' });
		});
	});

	describe('inquiries to a listed DJ', () => {
		const DJ_PROFILE = `at://${DJ}/${COLLECTION.profile}/self`;

		/**
		 * Saves DJ's profile as Neon with `performer` as its performer section (off when null) and Take inquiries as
		 * `takesInquiries`, and has staff list them.
		 */
		const listDj = async (performer: PerformerSection | null = { genres: ['techno'] }, takesInquiries = true) => {
			const current = await t.profiles.get(DJ);

			await t.profiles.save(await t.viewer(DJ), {
				basics: { name: 'Neon' },
				performer: performer ?? undefined,
				takesInquiries,
				avatar: 'keep',
				swap: current?.cid ?? null
			});
			await t.djListings.list(await t.viewer(ADMIN), DJ);
		};

		const ask = async (actor = PROMOTER) =>
			t.bookings.start({
				actor: await t.viewer(actor),
				performerUri: DJ_PROFILE,
				show: { title: 'Night' },
				message: 'Free?'
			});

		it('opens a thread with their profile that they answer for themself, and tells them', async () => {
			await listDj();
			const space = await ask();

			const { thread } = await t.bookings.thread(await t.viewer(DJ), space);
			expect(thread.performer).toEqual({ uri: DJ_PROFILE, kind: 'dj', name: 'Neon', href: `/@${DJ}`, avatarUrl: null });
			expect(
				thread.participants.map(({ did, role }) => [did, role]).toSorted(([a], [b]) => a.localeCompare(b))
			).toEqual([
				[DJ, 'performer'],
				[PROMOTER, 'promoter']
			]);
			expect(await titles(DJ)).toEqual(['New booking inquiry for Neon']);

			await t.bookings.message({ actor: await t.viewer(DJ), space, text: 'Yes' });
			await t.bookings.setStatus({ actor: await t.viewer(DJ), space, status: 'confirmed' });

			expect(await titles(PROMOTER)).toEqual(['Neon marked the booking confirmed', 'Neon sent a message']);
			// One inbox row per thread on each side, naming the DJ as their managers would be named.
			expect(await t.notifications.subjects(PROMOTER)).toMatchObject([
				{ title: 'Night', scope: 'Neon', summary: 'Neon sent a message and changed the status to Confirmed' }
			]);
			expect(await t.notifications.subjects(DJ)).toMatchObject([
				{ title: 'Night', scope: 'Neon', summary: 'The promoter sent a booking inquiry' }
			]);
			expect(await t.bookings.threadsFor(PROMOTER)).toMatchObject([
				{ space, status: 'confirmed', performer: { name: 'Neon' } }
			]);
		});

		it('keeps the thread from anyone outside it', async () => {
			await listDj();
			const space = await ask();

			await expect(t.bookings.thread(await t.viewer(OUTSIDER), space)).rejects.toBeInstanceOf(ForbiddenError);
			expect(await t.bookings.threadsFor(OUTSIDER)).toEqual([]);
		});

		it('lets staff read the thread through the site, keeping each read in the audit log, and write nothing', async () => {
			await listDj();
			const space = await ask();
			await t.bookings.message({ actor: await t.viewer(DJ), space, text: 'We can do it' });
			await t.staff.grant(await t.viewer(ADMIN), MOD, 'moderator');

			const seen = await t.bookings.thread(await t.viewer(MOD), space);

			expect(seen.events.at(-1)).toMatchObject({ text: 'We can do it' });
			expect(await t.audit.list({ action: 'booking.read' })).toMatchObject([{ actorDid: MOD, subject: space }]);
			await expect(t.bookings.message({ actor: await t.viewer(MOD), space, text: 'hi' })).rejects.toThrow(
				ForbiddenError
			);
			expect(await t.bookings.threadsFor(MOD)).toEqual([]);
		});

		it("lists the DJ's inquiry as their turn, with their name and page from the directory", async () => {
			await listDj();
			const space = await ask();

			const { threads, performerCount, performers } = await t.bookings.listFor(DJ);
			expect(threads).toMatchObject([{ space, performer: null, withdrawn: false }]);
			expect(bookingGroup(threads[0], DJ)).toBe('reply');
			expect(performerCount).toBe(1);
			expect((await performers)?.get(space)).toEqual({
				uri: DJ_PROFILE,
				kind: 'dj',
				name: 'Neon',
				href: `/@${DJ}`,
				avatarUrl: null
			});
		});

		it("refuses one to a DJ who isn't listed, has the DJ section off or hasn't turned on Take inquiries, and to themself", async () => {
			await expect(ask()).rejects.toThrow(NotFoundError);

			await listDj(null);
			await expect(ask()).rejects.toThrow(NotFoundError);

			await listDj({ genres: ['techno'] }, false);
			await expect(ask()).rejects.toThrow(NotFoundError);

			await listDj();
			await t.turnOn(DJ, 'promoter');
			await expect(ask(DJ)).rejects.toThrow("You can't send an inquiry to yourself");
			expect(await t.bookings.threadsFor(DJ)).toEqual([]);
		});

		it('keeps threads open after the DJ turns Take inquiries off, refusing only new ones', async () => {
			await listDj();
			const space = await ask();

			await listDj({ genres: ['techno'] }, false);
			await expect(ask()).rejects.toThrow(NotFoundError);

			await t.bookings.message({ actor: await t.viewer(PROMOTER), space, text: 'Still on?' });
			await t.bookings.message({ actor: await t.viewer(DJ), space, text: 'Yes' });
			await t.bookings.setStatus({ actor: await t.viewer(DJ), space, status: 'confirmed' });

			expect(await t.bookings.threadsFor(PROMOTER)).toMatchObject([{ space, status: 'confirmed' }]);
			const { events } = await t.bookings.thread(await t.viewer(DJ), space);
			expect(events.flatMap((event) => ('text' in event && event.text ? [event.text] : []))).toEqual([
				'Free?',
				'Still on?',
				'Yes'
			]);
		});

		it('gives the DJ the same answers as their managers', () => {
			for (const status of ['open', 'negotiating', 'confirmed', 'declined'])
				for (const answered of [false, true])
					expect(bookingActions('performer', status, answered)).toEqual(bookingActions('manager', status, answered));

			expect(bookingActions('performer', 'open', false).map((action) => action.status)).toEqual([
				'negotiating',
				'confirmed',
				'declined'
			]);
		});

		it('opens a synced thread with the DJ in it, but not from an inquiry the DJ sent themself', async () => {
			const value = { performer: DJ_PROFILE, message: 'Free?', createdAt: new Date().toISOString() };
			const space = await syncedSpace([PROMOTER, DJ]);
			const own = await syncedSpace([DJ]);

			await synced(space, PROMOTER, COLLECTION.bookingInquiry, value);
			await synced(own, DJ, COLLECTION.bookingInquiry, value);

			const threads = await t.bookings.threadsFor(DJ);
			expect(threads).toMatchObject([{ space, promoter: { did: PROMOTER } }]);
			expect(
				threads[0].participants.map(({ did, role }) => [did, role]).toSorted(([a], [b]) => a.localeCompare(b))
			).toEqual([
				[DJ, 'performer'],
				[PROMOTER, 'promoter']
			]);
		});

		it('brings the people in their space who answer bookings in as managers, leaving hidden ones out', async () => {
			await listDj();
			const space = await t.sharedSpaces.createDj(await t.viewer(DJ), DJ);
			const admin = await t.viewer(ADMIN);
			await t.sharedSpaces.addPerson(admin, space, { did: OUTSIDER, role: 'manager' });
			await t.sharedSpaces.addPerson(admin, space, { did: MOD, role: 'manager', hidden: true });

			const { thread } = await t.bookings.thread(await t.viewer(DJ), await ask());
			expect(
				thread.participants.map(({ did, role }) => [did, role]).toSorted(([a], [b]) => a.localeCompare(b))
			).toEqual([
				[DJ, 'performer'],
				[OUTSIDER, 'manager'],
				[PROMOTER, 'promoter']
			]);
		});
	});
});
