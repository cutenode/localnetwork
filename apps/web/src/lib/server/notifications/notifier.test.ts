import { beforeEach, describe, expect, it } from 'vitest';
import { ZodError } from 'zod';
import { type Db, openDatabase } from '../db';
import { silentLogger } from '../logger';
import { type NotifyInput, Notifier } from './notifier';

const DAY_MS = 86_400_000;

const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

const [pat, neon, remy] = ['did:plc:pat', 'did:plc:neon', 'did:plc:remy'];

const thread = 'at:space/did:plc:root/computer.localnetwork.booking/3mabc';

const message = (overrides: Partial<NotifyInput<'booking.message'>> = {}): NotifyInput<'booking.message'> => ({
	kind: 'booking.message',
	to: [neon, remy],
	key: `${thread}/${pat}/computer.localnetwork.booking.message/1`,
	subject: thread,
	data: { skey: '3mabc', title: 'Warehouse night', performerName: 'Neon Tide', from: 'promoter' },
	href: '/dashboard/bookings/3mabc',
	at: ago(60_000),
	...overrides
});

describe('Notifier', () => {
	let db: Db;
	let inbox: Notifier;

	beforeEach(async () => {
		db = await openDatabase(':memory:');
		inbox = new Notifier({ db, logger: silentLogger });
	});

	it("tells each recipient once per thing that happened, in words read from the item's kind", async () => {
		const input = message();
		expect(await inbox.notify(input)).toBe(2);
		// Indexing the same record again, from sync say, tells nobody twice.
		expect(await inbox.notify(message({ to: [neon, remy, neon] }))).toBe(0);
		expect(await inbox.list(pat)).toEqual([]);

		expect(await inbox.list(neon)).toEqual([
			{
				id: expect.any(String),
				topic: 'bookings',
				title: 'The promoter sent a message',
				body: 'Warehouse night',
				href: '/dashboard/bookings/3mabc',
				occurredAt: input.at,
				read: false
			}
		]);
		expect(await inbox.notify(message({ to: [] }))).toBe(0);
	});

	it('words each booking kind from the side that acted, naming the act and never who in it', async () => {
		const data = { skey: '3mabc', title: null, performerName: 'Neon Tide', from: 'act' } as const;
		await inbox.notify({
			...message({ key: 'inquiry', data: { ...data, from: 'promoter' } }),
			kind: 'booking.inquiry'
		});
		await inbox.notify({
			...message({ key: 'nameless', data: { ...data, performerName: null, from: 'promoter' } }),
			kind: 'booking.inquiry'
		});
		await inbox.notify(message({ key: 'reply', data }));
		await inbox.notify(message({ key: 'reply, unlisted', data: { ...data, performerName: null } }));
		await inbox.notify({
			...message({ key: 'status' }),
			kind: 'booking.status',
			data: { ...data, status: 'confirmed' }
		});

		const items = await inbox.list(neon);

		expect(items.map(({ title, body }) => ({ title, body }))).toEqual(
			expect.arrayContaining([
				{ title: 'New booking inquiry for Neon Tide', body: 'Booking inquiry' },
				{ title: 'New booking inquiry', body: 'Booking inquiry' },
				{ title: 'Neon Tide sent a message', body: 'Booking inquiry' },
				{ title: 'The DJ sent a message', body: 'Booking inquiry' },
				{ title: 'Neon Tide marked the booking confirmed', body: 'Booking inquiry' }
			])
		);
		expect(items).toHaveLength(5);
	});

	it('leaves out what happened too long ago to be news, like a re-sync of old records', async () => {
		expect(await inbox.notify(message({ at: ago(15 * DAY_MS) }))).toBe(0);
		expect(await inbox.notify(message({ at: 'not a date' }))).toBe(0);
		expect(await inbox.notify(message({ at: ago(13 * DAY_MS) }))).toBe(2);
	});

	it('refuses data that does not fit the kind, and links only within the site', async () => {
		// SAFETY: deliberately not one of the sides the kind allows, as a producer with a bug would pass.
		const from = 'manager' as 'act';
		await expect(
			inbox.notify(message({ data: { skey: '3mabc', title: null, performerName: null, from } }))
		).rejects.toThrow(ZodError);

		await inbox.notify(message({ href: 'https://elsewhere.example/phish' }));
		expect((await inbox.list(neon))[0].href).toBe('/dashboard/inbox');
	});

	it('shows items it no longer knows how to word as something that changed, still linking there', async () => {
		await inbox.notify(message());
		await db.updateTable('notification').set({ kind: 'event.retired' }).where('recipientDid', '=', neon).execute();
		await db.updateTable('notification').set({ data: '{"skey":1}' }).where('recipientDid', '=', remy).execute();

		for (const did of [neon, remy]) {
			expect(await inbox.list(did)).toEqual([
				expect.objectContaining({ topic: null, title: 'Something changed', href: '/dashboard/bookings/3mabc' })
			]);
		}
	});

	it('lists newest first, a page at a time', async () => {
		for (const minutes of [5, 4, 3, 2, 1]) {
			await inbox.notify(message({ key: `m${minutes}`, at: ago(minutes * 60_000) }));
		}

		const first = await inbox.list(neon, { limit: 2 });
		const second = await inbox.list(neon, { limit: 2, before: first.at(-1)?.id });
		const third = await inbox.list(neon, { limit: 2, before: second.at(-1)?.id });
		const times = [...first, ...second, ...third].map((item) => item.occurredAt);

		expect(times).toEqual(times.toSorted().toReversed());
		expect(new Set(times).size).toBe(5);
		// Someone else's item is no place to start from.
		const theirs = (await inbox.list(remy))[0].id;
		expect(await inbox.list(neon, { limit: 2, before: theirs })).toEqual(first);
	});

	it("counts and marks only the recipient's own items read", async () => {
		await inbox.notify(message({ key: 'a' }));
		await inbox.notify(message({ key: 'b', subject: 'at:space/did:plc:root/computer.localnetwork.booking/other' }));
		await inbox.notify(message({ key: 'c' }));
		expect(await inbox.unreadCount(neon)).toBe(3);

		// Opening the newest item reads everything about its thread, which is what its inbox row stood for.
		const [item] = await inbox.list(neon);
		expect(await inbox.open(remy, item.id)).toBeNull();
		expect(await inbox.open(neon, item.id)).toBe('/dashboard/bookings/3mabc');
		expect(await inbox.unreadCount(neon)).toBe(1);
		expect(await inbox.unreadCount(remy)).toBe(3);

		await inbox.markReadBySubject(remy, thread);
		expect(await inbox.unreadCount(remy)).toBe(1);
		expect(await inbox.unreadCount(neon)).toBe(1);

		await inbox.markAllRead(neon);
		expect(await inbox.unreadCount(neon)).toBe(0);
		expect((await inbox.list(neon)).every((listed) => listed.read)).toBe(true);
		expect(await inbox.unreadCount(remy)).toBe(1);
	});

	describe('subjects', () => {
		const other = 'at:space/did:plc:root/computer.localnetwork.booking/other';

		const act = { skey: 'other', title: 'Closing Night', performerName: 'Neon Tide', from: 'act' } as const;

		/** A thread the promoter wrote in twice, then moved on, and an older one where the act wrote. */
		async function threads() {
			await inbox.notify(message({ key: 'o1', subject: other, data: act, at: ago(9 * 60_000) }));
			await inbox.notify(message({ key: 'm1', at: ago(5 * 60_000) }));
			await inbox.notify(message({ key: 'm2', at: ago(4 * 60_000) }));
			await inbox.notify({
				...message({ key: 's1', at: ago(3 * 60_000) }),
				kind: 'booking.status',
				data: { ...message().data, status: 'negotiating' }
			});
		}

		it('makes a row per thread, the latest first, saying what happened since it was read', async () => {
			await threads();

			expect(await inbox.subjects(neon)).toEqual([
				{
					id: expect.any(String),
					topic: 'bookings',
					title: 'Warehouse night',
					scope: 'Neon Tide',
					summary: 'The promoter sent 2 messages and changed the status to Negotiating',
					href: '/dashboard/bookings/3mabc',
					occurredAt: expect.any(String),
					unread: true
				},
				expect.objectContaining({ title: 'Closing Night', summary: 'Neon Tide sent a message', unread: true })
			]);
			expect(await inbox.subjects(pat)).toEqual([]);
		});

		it('says only the latest thing once a row is read, and starts over from there', async () => {
			await threads();
			await inbox.markReadBySubject(neon, thread);
			await inbox.notify(message({ key: 'm3', subject: other, data: { ...act, from: 'promoter' }, at: ago(60_000) }));

			const [closing, warehouse] = await inbox.subjects(neon);

			expect(closing).toMatchObject({
				title: 'Closing Night',
				summary: 'Neon Tide sent a message and the promoter sent a message',
				unread: true
			});
			expect(warehouse).toMatchObject({ summary: 'The promoter changed the status to Negotiating', unread: false });
		});

		it('opens a row by its newest item, reading the whole thread', async () => {
			await threads();
			const [row] = await inbox.subjects(neon);

			expect(await inbox.open(neon, row.id)).toBe('/dashboard/bookings/3mabc');
			expect((await inbox.subjects(neon)).map((listed) => listed.unread)).toEqual([false, true]);
		});

		it('pages a row at a time, from the row after the one given', async () => {
			await threads();
			const [first] = await inbox.subjects(neon, { limit: 1 });
			const second = await inbox.subjects(neon, { limit: 1, before: first.id });

			expect(second.map((row) => row.title)).toEqual(['Closing Night']);
			expect(await inbox.subjects(neon, { limit: 1, before: second[0].id })).toEqual([]);
			// Someone else's item is no place to start from.
			const [theirs] = await inbox.subjects(remy);
			expect(await inbox.subjects(neon, { limit: 1, before: theirs.id })).toEqual([first]);
		});

		it("words a row of items it doesn't know as something that changed", async () => {
			await inbox.notify(message());
			await inbox.notify(message({ key: 'again' }));
			await db.updateTable('notification').set({ kind: 'event.retired' }).execute();

			expect(await inbox.subjects(neon)).toEqual([
				expect.objectContaining({ topic: null, title: 'Something changed', summary: '2 things changed' })
			]);
		});
	});

	it('keeps read items for 90 days and unread ones for 180', async () => {
		await inbox.notify(message());
		await inbox.markAllRead(neon);

		expect(await inbox.prune(Date.now() + 89 * DAY_MS)).toBe(0);
		expect(await inbox.prune(Date.now() + 91 * DAY_MS)).toBe(1);
		expect(await inbox.unreadCount(remy)).toBe(1);
		expect(await inbox.prune(Date.now() + 181 * DAY_MS)).toBe(1);
		expect(await inbox.list(remy)).toEqual([]);
	});
});
