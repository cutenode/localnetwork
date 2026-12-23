import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CALENDAR_EVENT, COLLECTION } from '#lib/nsid.ts';
import { ADDRESS } from '#lib/places.ts';
import { EVENT_STATUS } from '#lib/shows.ts';
import type { Address, EventMedia, Viewer } from '#lib/types.ts';
import { validateRecord } from '../atproto/lexicons';
import type { JsonRecord } from '../atproto/repo-client';
import { parseSpaceUri } from '../atproto/spaces';
import { ForbiddenError, NotFoundError, UserError } from '../core';
import { HappyViewError } from '../happyview/client';
import { performerUri } from '../performer-uri';
import { GroupDisconnectedError, GroupInactiveError } from '../groups/sessions';
import { SpaceNotFoundError, SpaceUnavailableError } from '../sync/space-reader';
import { attributionsIn } from '../testing/attributions';
import { createTestServices, PUBLIC_URL, ROOT } from '../testing/core';
import { pngBytes } from '../testing/images';
import { BERLIN, givePoint } from '../testing/performers';
import { writtenLog } from '../testing/written-log';
import { calendarCopy, type EventInput, ZoneChangeError } from './events';
import { STALE_PAGE } from './shared-spaces';
import type { VenueView } from './venues';

const ADMIN = 'did:plc:admin';

const HOST = 'did:plc:host';

const DOOR = 'did:plc:door';

const OWNER = 'did:plc:owner';

const BOOKER = 'did:plc:booker';

const DJ = performerUri(ROOT, { kind: 'dj', did: 'did:plc:dj' });

describe('EventService', () => {
	let t: Awaited<ReturnType<typeof createTestServices>>;
	let host: Viewer;
	let party: string;
	let venue: VenueView;
	let act: string;

	beforeEach(async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(new Date('2026-11-13T12:00:00Z'));
		t = await createTestServices({ admins: [ADMIN] });
		await t.turnOn(HOST, 'performer');
		const admin = await t.viewer(ADMIN);
		host = await t.viewer(HOST);
		party = await t.parties.start(host, { basics: { name: 'Night Shift' }, avatar: 'keep', publish: true });
		await t.sharedSpaces.addPerson(admin, party, { did: DOOR, role: 'door' });
		venue = await t.venues.add(admin, {
			name: 'Tresor',
			address: { country: 'DE', locality: 'Berlin' },
			geo: { latitude: '52.51', longitude: '13.42' }
		});
		await t.sharedSpaces.addPerson(admin, venue.space, { did: OWNER, role: 'owner' });
		await t.sharedSpaces.addPerson(admin, venue.space, { did: BOOKER, role: 'booker' });
		const actSpace = await t.sharedSpaces.createAct(host, { form: 'duo', basics: { name: 'Crew' } });
		act = (await t.performerRegistry.byKey(actSpace.split('/').at(-1)!))!.uri;
	});
	afterEach(async () => {
		vi.useRealTimers();
		await t.audit.idle();
		await t.db.destroy();
	});

	const input = (overrides: Partial<EventInput> = {}): EventInput => ({
		name: 'Winter Opening',
		date: '2026-12-05',
		start: '23:00',
		end: '06:00',
		venue: venue.space,
		audience: 'public',
		publish: true,
		...overrides
	});

	/** Only a name: what a new draft starts with. */
	const bare: EventInput = { name: 'Winter Opening', audience: 'public', publish: false };

	const stored = (uri: string) => {
		const rkey = uri.split('/').at(-1)!;

		return t.net.spaceRecords.get(`${party}|${ROOT}|${COLLECTION.event}|${rkey}`)!;
	};

	/** The keys of the root's approval records in the venue's space. */
	const approvalsIn = (space: string) =>
		[...t.net.spaceRecords.keys()].flatMap((key) => {
			const [at, repo, collection, rkey] = key.split('|');

			return at === space && repo === ROOT && collection === COLLECTION.venueApproval ? [rkey] : [];
		});

	const approvalOf = (rkey: string) =>
		t.net.spaceRecords.get(`${venue.space}|${ROOT}|${COLLECTION.venueApproval}|${rkey}`)?.value;

	const audited = async (action: string) => {
		await t.audit.idle();

		return (await t.audit.list({ action })).map(({ actorRole, summary, changes }) => ({
			actorRole,
			summary,
			changes: JSON.parse(changes ?? '[]')
		}));
	};

	it('writes the card colors the form sends, and drops them when a save leaves them out', async () => {
		const own = { background: '#14213d', accent: '#fca311' };
		const uri = await t.events.create(host, party, { ...bare, cardColors: own });

		expect(stored(uri).value.cardColors).toEqual(own);
		expect(() => validateRecord(COLLECTION.event, stored(uri).value)).not.toThrow();

		await t.events.update(host, uri, { ...bare, swap: stored(uri).cid });
		expect(stored(uri).value).not.toHaveProperty('cardColors');
	});

	it('creates a published event in the party space, on the venue clock, for someone with events.manage', async () => {
		const uri = await t.events.create(host, party, {
			...input({ tickets: 'https://tickets.example/winter', description: ' Doors at eleven. ' }),
			lineup: [{ performer: act, start: '23:00', end: '02:00' }, { performer: DJ, start: '02:00' }, { performer: DJ }]
		});

		const record = stored(uri).value;
		expect(() => validateRecord(COLLECTION.event, record)).not.toThrow();
		expect(record).toMatchObject({
			name: 'Winter Opening',
			description: 'Doors at eleven.',
			startsAt: '2026-12-05T23:00:00+01:00',
			endsAt: '2026-12-06T06:00:00+01:00',
			venue: venue.space,
			tickets: 'https://tickets.example/winter',
			status: EVENT_STATUS.scheduled,
			audience: 'public',
			publishedAt: '2026-11-13T12:00:00.000Z',
			lineup: [
				{ performer: act, startsAt: '2026-12-05T23:00:00+01:00', endsAt: '2026-12-06T02:00:00+01:00' },
				{ performer: DJ, startsAt: '2026-12-06T02:00:00+01:00' },
				{ performer: DJ }
			],
			createdBy: HOST
		});
		expect(record.linkToken).toBeUndefined();
		expect(await t.events.ofParty(party)).toEqual([
			expect.objectContaining({ uri, space: party, cid: stored(uri).cid })
		]);
		expect(await audited('event.create')).toEqual([
			{ actorRole: 'member', summary: 'Created Winter Opening', changes: [] }
		]);

		await expect(t.events.create(await t.viewer(DOOR), party, input())).rejects.toBeInstanceOf(ForbiddenError);
		await expect(t.events.create(host, venue.space, input())).rejects.toBeInstanceOf(NotFoundError);
	});

	it('refuses an event without a name, at a venue it cannot place, with a bad ticket link or a lineup that is gone', async () => {
		const placeless = await t.venues.add(host, { name: 'Nowhere', address: { country: 'DE' } });

		await expect(t.events.create(host, party, input({ name: ' ' }))).rejects.toThrow(
			new UserError('Give the event a name')
		);
		await expect(t.events.create(host, party, input({ venue: `${venue.space}x` }))).rejects.toThrow(
			new UserError('Pick a venue')
		);
		await expect(t.events.create(host, party, input({ venue: placeless.space }))).rejects.toThrow(
			new UserError("That venue has no location yet, so its clock isn't known")
		);
		await expect(t.events.create(host, party, input({ tickets: 'tickets.example' }))).rejects.toThrow(
			new UserError('Use a full web address for tickets, starting with https://')
		);
		await expect(
			t.events.create(host, party, input({ lineup: [{ performer: `at://${ROOT}/${COLLECTION.listing}/3gone` }] }))
		).rejects.toThrow(new UserError('Someone on the lineup is no longer on the site'));
	});

	describe('drafts', () => {
		it('keeps a draft with only a name, out of every list and closed to visitors', async () => {
			const uri = await t.events.create(host, party, bare);

			expect(stored(uri).value).toEqual({
				$type: COLLECTION.event,
				name: 'Winter Opening',
				status: EVENT_STATUS.scheduled,
				audience: 'public',
				timeZone: 'UTC',
				createdBy: HOST,
				createdAt: '2026-11-13T12:00:00.000Z',
				updatedAt: '2026-11-13T12:00:00.000Z'
			});
			expect(await t.events.get(uri)).toMatchObject({ venue: null, approved: false, standing: { listed: false } });
			expect(await t.events.open(uri, null)).toBeNull();
			expect(await audited('event.create')).toEqual([
				{ actorRole: 'member', summary: 'Created Winter Opening as a draft', changes: [] }
			]);

			// Named at a venue, a draft still isn't listed there or waiting for it, and the venue can't approve it.
			const named = await t.events.create(host, party, input({ publish: false }));
			expect(await t.events.get(named)).toMatchObject({ standing: { listed: false, confirmed: false } });
			expect(await t.events.waiting(venue.space)).toEqual([]);
			await expect(t.events.approve(await t.viewer(OWNER), named)).rejects.toBeInstanceOf(NotFoundError);
			// Undated drafts come after dated events.
			expect((await t.events.ofParty(party)).map((event) => event.uri)).toEqual([named, uri]);

			// Saving a draft without publishing keeps it a draft.
			await t.events.update(host, uri, { ...bare, name: 'Winter Opening II', swap: stored(uri).cid });
			expect(stored(uri).value).toMatchObject({ name: 'Winter Opening II' });
			expect(stored(uri).value.publishedAt).toBeUndefined();
		});

		it('needs a date, a venue and a published party to publish, and times need a date and a start', async () => {
			for (const missing of [{ date: undefined, start: undefined }, { venue: undefined }])
				await expect(t.events.create(host, party, input({ ...missing, end: undefined }))).rejects.toThrow(
					new UserError('Add a date and a venue to publish it')
				);

			await expect(t.events.create(host, party, { ...bare, date: '2026-12-05' })).rejects.toThrow(
				new UserError('Add the date and when it starts')
			);
			await expect(t.events.create(host, party, { ...bare, start: '23:00' })).rejects.toThrow(
				new UserError('Add the date and when it starts')
			);
			await expect(
				t.events.create(host, party, { ...bare, venue: venue.space, lineup: [{ performer: DJ, start: '01:00' }] })
			).rejects.toThrow(new UserError("Add the night's date before set times"));

			// A venue without times is fine for a draft.
			const uri = await t.events.create(host, party, { ...bare, venue: venue.space });
			expect(stored(uri).value).toMatchObject({ venue: venue.space });
			expect(stored(uri).value.startsAt).toBeUndefined();

			// A published event never shows a party that's still a draft.
			const draftParty = await t.parties.start(host, {
				basics: { name: 'Next Thing' },
				avatar: 'keep',
				publish: false
			});

			await expect(t.events.create(host, draftParty, input())).rejects.toThrow(
				new UserError('Publish the party first')
			);
			await t.events.create(host, draftParty, input({ publish: false }));
		});

		it('publishes a draft once, keeping when it was first published, without calling it rescheduled', async () => {
			const uri = await t.events.create(host, party, input({ publish: false }));

			vi.setSystemTime(new Date('2026-11-14T09:00:00Z'));
			await t.events.update(host, uri, { ...input({ start: '22:00' }), swap: stored(uri).cid });
			expect(stored(uri).value).toMatchObject({
				publishedAt: '2026-11-14T09:00:00.000Z',
				status: EVENT_STATUS.scheduled
			});
			expect(await t.events.open(uri, null)).toMatchObject({ uri, standing: { listed: true, confirmed: false } });

			await t.events.update(host, uri, { ...input({ start: '22:00', publish: false }), swap: stored(uri).cid });
			expect(stored(uri).value.publishedAt).toBe('2026-11-14T09:00:00.000Z');
			// A published event can't lose what publishing it needed.
			await expect(
				t.events.update(host, uri, { ...input({ venue: undefined, publish: false }), swap: stored(uri).cid })
			).rejects.toThrow(new UserError('Add a date and a venue to publish it'));

			// Newest first.
			expect((await audited('event.update')).map(({ summary }) => summary)).toEqual([
				'Updated Winter Opening',
				'Published Winter Opening'
			]);
		});
	});

	describe('time zones', () => {
		const NEW_YORK = { $type: ADDRESS, locality: 'New York', country: 'US' } satisfies Address;

		const night = { date: '2026-12-05', start: '23:00', end: '06:00' };

		/** A published party, with `location` as its area. */
		const partyIn = (location: Address) =>
			t.parties.start(host, { basics: { name: 'Elsewhere', location }, avatar: 'keep', publish: true });

		it("keeps a venue-less draft's times on its party's area, else its creator's, else UTC", async () => {
			const utc = await t.events.create(host, party, { ...bare, ...night });
			expect(stored(utc).value).toMatchObject({
				startsAt: '2026-12-05T23:00:00Z',
				endsAt: '2026-12-06T06:00:00Z',
				timeZone: 'UTC'
			});

			await givePoint(t, BERLIN);
			await givePoint(t, NEW_YORK, { latE6: 40_712_800, lngE6: -74_006_000 });
			const berlin = await partyIn(BERLIN);
			const inBerlin = await t.events.create(host, berlin, { ...bare, ...night });
			expect(
				t.net.spaceRecords.get(`${berlin}|${ROOT}|${COLLECTION.event}|${inBerlin.split('/').at(-1)}`)?.value
			).toMatchObject({ startsAt: '2026-12-05T23:00:00+01:00', timeZone: 'Europe/Berlin' });

			// A city with no point gives no zone, so the creator's profile's does.
			await t.net.client(HOST).putRecord({
				collection: COLLECTION.profile,
				rkey: 'self',
				record: {
					$type: COLLECTION.profile,
					basics: { name: 'Host', location: NEW_YORK },
					createdAt: '2026-10-30T00:00:00.000Z',
					updatedAt: '2026-10-30T00:00:00.000Z'
				}
			});
			const typed = await partyIn({ ...BERLIN, locality: 'Leipzig' });
			const inNewYork = await t.events.create(host, typed, { ...bare, ...night });
			expect(
				t.net.spaceRecords.get(`${typed}|${ROOT}|${COLLECTION.event}|${inNewYork.split('/').at(-1)}`)?.value
			).toMatchObject({ startsAt: '2026-12-05T23:00:00-05:00', timeZone: 'America/New_York' });
		});

		it('takes a time zone the draft is given, keeps it through saves, and refuses one that is not real', async () => {
			const uri = await t.events.create(host, party, { ...bare, ...night, timeZone: 'Asia/Kolkata' });
			expect(stored(uri).value).toMatchObject({ startsAt: '2026-12-05T23:00:00+05:30', timeZone: 'Asia/Kolkata' });

			await t.events.update(host, uri, { ...bare, ...night, name: 'Renamed', swap: stored(uri).cid });
			expect(stored(uri).value).toMatchObject({ startsAt: '2026-12-05T23:00:00+05:30', timeZone: 'Asia/Kolkata' });

			await expect(t.events.create(host, party, { ...bare, timeZone: 'Mars/Olympus' })).rejects.toThrow(
				new UserError('Pick a time zone from the list')
			);
		});

		it("hands a draft's times to the venue's clock, asking first when that moves them", async () => {
			const lineup = [{ performer: DJ, start: '01:00', end: '03:00' }];
			const uri = await t.events.create(host, party, { ...bare, ...night, lineup });

			const save = (overrides: Partial<EventInput>) =>
				t.events.update(host, uri, { ...input({ publish: false, lineup, ...overrides }), swap: stored(uri).cid });

			// UTC's 23:00 is midnight in Berlin, so picking Tresor asks which to keep.
			await expect(save({})).rejects.toBeInstanceOf(ZoneChangeError);
			await expect(save({})).rejects.toMatchObject({
				from: 'UTC',
				to: 'Europe/Berlin',
				options: { clock: '2026-12-05T23:00:00+01:00', instant: '2026-12-06T00:00:00+01:00' }
			});

			await save({ zoneChange: 'instant' });
			expect(stored(uri).value).toMatchObject({
				startsAt: '2026-12-06T00:00:00+01:00',
				endsAt: '2026-12-06T07:00:00+01:00',
				venue: venue.space,
				lineup: [{ performer: DJ, startsAt: '2026-12-06T02:00:00+01:00', endsAt: '2026-12-06T04:00:00+01:00' }]
			});
			expect(stored(uri).value.timeZone).toBeUndefined();

			// Back to a draft on New York's clock, then on to the venue keeping the times as entered.
			await save({ venue: undefined, timeZone: 'America/New_York', zoneChange: 'clock' });
			expect(stored(uri).value).toMatchObject({ startsAt: '2026-12-05T23:00:00-05:00', timeZone: 'America/New_York' });
			await save({ zoneChange: 'clock' });
			expect(stored(uri).value).toMatchObject({ startsAt: '2026-12-05T23:00:00+01:00', venue: venue.space });
		});

		it('moves a published event to a venue on another clock without calling it rescheduled, kept at the same moments', async () => {
			const uri = await t.events.create(host, party, input());

			const london = await t.venues.add(await t.viewer(ADMIN), {
				name: 'Fabric',
				address: { country: 'GB', locality: 'London' },
				geo: { latitude: '51.52', longitude: '-0.10' }
			});

			await expect(
				t.events.update(host, uri, { ...input({ venue: london.space }), swap: stored(uri).cid })
			).rejects.toBeInstanceOf(ZoneChangeError);
			await t.events.update(host, uri, {
				...input({ venue: london.space, zoneChange: 'instant' }),
				swap: stored(uri).cid
			});
			expect(stored(uri).value).toMatchObject({
				startsAt: '2026-12-05T22:00:00Z',
				venue: london.space,
				status: EVENT_STATUS.scheduled
			});
		});

		it('asks nothing when the new clock reads the same moments', async () => {
			const uri = await t.events.create(host, party, { ...bare, ...night, end: undefined, timeZone: 'Europe/Paris' });

			await t.events.update(host, uri, { ...input({ publish: false, end: undefined }), swap: stored(uri).cid });
			expect(stored(uri).value).toMatchObject({ startsAt: '2026-12-05T23:00:00+01:00', venue: venue.space });
		});
	});

	describe('private events', () => {
		it('opens only with its link token, for anyone, and is never listed', async () => {
			const uri = await t.events.create(host, party, input({ audience: 'private' }));
			const token = (await t.events.get(uri))?.record.linkToken ?? '';

			expect(token).toMatch(/^[\w-]{43}$/);
			expect(await t.events.open(uri, null)).toBeNull();
			expect(await t.events.open(uri, 'x'.repeat(43))).toBeNull();
			expect(await t.events.open(uri, token.slice(1))).toBeNull();
			expect(await t.events.open(uri, token)).toMatchObject({ uri, standing: { listed: false } });

			const open = await t.events.create(host, party, input());
			expect(await t.events.open(open, null)).toMatchObject({ uri: open });
			expect(await t.events.open(`${open}x`, null)).toBeNull();
		});

		it('resets the link for someone with events.manage or staff, so the old one stops working', async () => {
			const uri = await t.events.create(host, party, input({ audience: 'private' }));
			const token = async () => (await t.events.get(uri))?.record.linkToken ?? '';
			const first = await token();

			await t.events.resetLink(host, uri);
			const second = await token();
			expect(second).toMatch(/^[\w-]{43}$/);
			expect(second).not.toBe(first);
			expect(await t.events.open(uri, first)).toBeNull();
			expect(await t.events.open(uri, second)).toMatchObject({ uri });

			await t.events.resetLink(await t.viewer(ADMIN), uri);
			expect(stored(uri).value.linkToken).not.toBe(second);
			// Who reset it is on record, newest first, and the tokens never are.
			expect(await audited('event.resetLink')).toEqual([
				{ actorRole: 'admin', summary: 'Reset the link to Winter Opening', changes: [] },
				{ actorRole: 'member', summary: 'Reset the link to Winter Opening', changes: [] }
			]);

			await expect(t.events.resetLink(await t.viewer(DOOR), uri)).rejects.toBeInstanceOf(ForbiddenError);
			await expect(t.events.resetLink(host, await t.events.create(host, party, input()))).rejects.toThrow(
				new UserError('Only a private event has a link to reset')
			);
		});
	});

	it('saves over the version opened, marking a moved start rescheduled and dropping what was cleared', async () => {
		const uri = await t.events.create(
			host,
			party,
			input({ tickets: 'https://tickets.example/a', audience: 'private' })
		);

		const first = stored(uri);

		await t.events.update(host, uri, { ...input({ name: 'Winter Opening II', audience: 'private' }), swap: first.cid });
		expect(stored(uri).value).toMatchObject({ name: 'Winter Opening II', status: EVENT_STATUS.scheduled });
		expect(stored(uri).value.tickets).toBeUndefined();
		// The link stays the same while it stays private.
		expect(stored(uri).value.linkToken).toBe(first.value.linkToken);

		await expect(t.events.update(host, uri, { ...input(), swap: first.cid })).rejects.toThrow(
			new UserError(STALE_PAGE, 409)
		);

		await t.events.update(host, uri, { ...input({ start: '22:00' }), swap: stored(uri).cid });
		expect(stored(uri).value).toMatchObject({ status: EVENT_STATUS.rescheduled, audience: 'public', createdBy: HOST });
		expect(stored(uri).value.linkToken).toBeUndefined();

		await expect(
			t.events.update(await t.viewer(DOOR), uri, { ...input(), swap: stored(uri).cid })
		).rejects.toBeInstanceOf(ForbiddenError);
		await expect(t.events.update(host, `${uri}x`, { ...input(), swap: 'bafy' })).rejects.toBeInstanceOf(NotFoundError);
		await expect(t.events.update(host, venue.space, { ...input(), swap: 'bafy' })).rejects.toBeInstanceOf(
			NotFoundError
		);
	});

	it("names the description's language, keeping the one it had through saves that leave it as it was", async () => {
		const uri = await t.events.create(host, party, input({ description: 'Doors at eleven.' }));
		expect(stored(uri).value.langs).toEqual(['en']);
		// As if someone had written it in German.
		stored(uri).value.langs = ['de'];

		await t.events.update(host, uri, {
			...input({ name: 'Winter Opening II', description: 'Doors at eleven.' }),
			swap: stored(uri).cid
		});
		expect(stored(uri).value.langs).toEqual(['de']);

		await t.events.update(host, uri, { ...input({ description: 'Doors at ten.' }), swap: stored(uri).cid });
		expect(stored(uri).value.langs).toEqual(['en']);

		await t.events.update(host, uri, { ...input(), swap: stored(uri).cid });
		expect(stored(uri).value.langs).toBeUndefined();
	});

	it("logs a staff save with each field's before and after, but never the link token", async () => {
		const uri = await t.events.create(host, party, input());

		await t.events.update(await t.viewer(ADMIN), uri, {
			...input({ name: 'Winter Closing', audience: 'private' }),
			swap: stored(uri).cid
		});

		expect(await audited('event.update')).toEqual([
			{
				actorRole: 'admin',
				summary: 'Updated Winter Closing',
				changes: [
					{ field: 'audience', before: 'public', after: 'private' },
					{ field: 'name', before: 'Winter Opening', after: 'Winter Closing' }
				]
			}
		]);
	});

	it('cancels an event, which stays with the party as cancelled through later edits', async () => {
		const uri = await t.events.create(host, party, input());

		await t.events.cancel(host, uri, stored(uri).cid);
		expect(stored(uri).value.status).toBe(EVENT_STATUS.cancelled);

		await t.events.update(host, uri, { ...input({ start: '21:00' }), swap: stored(uri).cid });
		expect((await t.events.get(uri))?.record.status).toBe(EVENT_STATUS.cancelled);
	});

	describe('calendar copy', () => {
		const copyOf = (uri: string) => t.net.records.get(`${ROOT}|${CALENDAR_EVENT}|${uri.split('/').at(-1)}`)?.value;

		it("keeps a published public event's calendar copy in the root's repo, in step with each save", async () => {
			const uri = await t.events.create(host, party, input({ publish: false }));
			const rkey = uri.split('/').at(-1)!;
			const key = parseSpaceUri(party)!.skey;

			expect(copyOf(uri)).toBeUndefined();

			await t.events.update(host, uri, {
				...input({ tickets: 'https://tickets.example/winter', description: 'Doors at eleven.' }),
				swap: stored(uri).cid
			});

			const copy = copyOf(uri);
			expect(() => validateRecord(CALENDAR_EVENT, copy!)).not.toThrow();
			expect(copy).toEqual({
				$type: CALENDAR_EVENT,
				name: 'Winter Opening',
				description: 'Doors at eleven.',
				startsAt: '2026-12-05T23:00:00+01:00',
				endsAt: '2026-12-06T06:00:00+01:00',
				mode: `${CALENDAR_EVENT}#inperson`,
				status: EVENT_STATUS.scheduled,
				locations: [
					{ $type: 'community.lexicon.location.address', country: 'DE', locality: 'Berlin', name: 'Tresor' },
					{ $type: 'community.lexicon.location.geo', latitude: '52.51', longitude: '13.42', name: 'Tresor' },
					{
						$type: `${CALENDAR_EVENT}#uri`,
						uri: `${PUBLIC_URL}/venue/${venue.skey}/tresor`,
						name: 'Tresor'
					}
				],
				uris: [
					{ uri: 'https://tickets.example/winter', name: 'Tickets' },
					{ uri: `${PUBLIC_URL}/party/${key}/${rkey}/winter-opening`, name: 'Local Network' }
				],
				createdAt: stored(uri).value.publishedAt
			});
			// The directory keeps the root's, as it does a manager's.
			expect((await t.indexedRepo.getRecords([`at://${ROOT}/${CALENDAR_EVENT}/${rkey}`])).size).toBe(1);

			await t.events.cancel(host, uri, stored(uri).cid);
			expect(copyOf(uri)).toMatchObject({ status: EVENT_STATUS.cancelled });

			await t.events.update(host, uri, { ...input({ audience: 'private' }), swap: stored(uri).cid });
			expect(copyOf(uri)).toBeUndefined();
		});

		it('reads an event without a status as scheduled, and leaves out coordinates its venue lacks', async () => {
			const placeless = await t.venues.add(host, { name: 'Nowhere', address: { country: 'DE' } });
			const { status: _, ...record } = stored(await t.events.create(host, party, input())).value;

			await t.net.client(ROOT).putSpaceRecord({
				space: party,
				collection: COLLECTION.event,
				rkey: '3e1',
				record: { ...record, venue: placeless.space }
			});

			expect(calendarCopy((await t.events.get(`${party}/${ROOT}/${COLLECTION.event}/3e1`))!, PUBLIC_URL)).toMatchObject(
				{
					status: EVENT_STATUS.scheduled,
					locations: [
						{ $type: 'community.lexicon.location.address', country: 'DE', name: 'Nowhere' },
						{ $type: `${CALENDAR_EVENT}#uri`, name: 'Nowhere' }
					]
				}
			);
		});

		it('keeps one only while the venue lists the event: after it confirms, and as its mode and blocks change', async () => {
			const owner = await t.viewer(OWNER);
			const partyListing = `at://${ROOT}/${COLLECTION.listing}/${party.split('/').at(-1)}`;

			await t.venues.setApproval(owner, venue.space, 'approval');
			const uri = await t.events.create(host, party, input());

			// Under Venue approves, waiting for the venue isn't listed, so it has none until it's confirmed.
			expect(copyOf(uri)).toBeUndefined();
			await t.events.approve(owner, uri);
			expect(copyOf(uri)).toMatchObject({ name: 'Winter Opening' });

			// A blocked party's event is never confirmed, so under Venue approves it leaves the list.
			await t.venues.block(owner, venue.space, partyListing);
			expect(await t.events.reconcileCalendarCopies(venue.space)).toBe(1);
			expect(copyOf(uri)).toBeUndefined();

			// Anyone can list shows it waiting for the venue, blocked or not.
			await t.venues.setApproval(owner, venue.space, 'open');
			expect(await t.events.reconcileCalendarCopies(venue.space)).toBe(1);
			expect(copyOf(uri)).toBeDefined();

			await t.venues.setApproval(owner, venue.space, 'approval');
			const [block] = await t.venues.blocks(venue.space);
			await t.venues.unblock(owner, venue.space, block.rkey);
			expect(await t.events.reconcileCalendarCopies()).toBe(0);
			expect(copyOf(uri)).toBeDefined();
		});

		it('takes one down once the night ends waiting for the venue, and only writes what differs', async () => {
			const waiting = await t.events.create(host, party, input());
			const confirmed = await t.events.create(host, party, input({ name: 'Winter Closing' }));
			await t.events.approve(await t.viewer(OWNER), confirmed);

			expect(await t.events.reconcileCalendarCopies()).toBe(0);

			// 6:00 on the venue's clock the morning after.
			vi.setSystemTime(new Date('2026-12-06T05:00:00Z'));
			expect(await t.events.reconcileCalendarCopies()).toBe(1);
			expect(copyOf(waiting)).toBeUndefined();
			// A confirmed one past its night is just a past event, still on calendars.
			expect(copyOf(confirmed)).toMatchObject({ name: 'Winter Closing' });
			expect(await t.events.reconcileCalendarCopies()).toBe(0);
		});

		it("attributes each write to the copy in the party's space, to the party's person who caused it or the root", async () => {
			const owner = await t.viewer(OWNER);
			await t.venues.setApproval(owner, venue.space, 'approval');
			const uri = await t.events.create(host, party, input());
			const copy = `at://${ROOT}/${CALENDAR_EVENT}/${uri.split('/').at(-1)}`;
			await t.events.approve(owner, uri);
			await t.events.update(host, uri, { ...input({ name: 'Winter Closing' }), swap: stored(uri).cid });
			await t.venues.block(owner, venue.space, `at://${ROOT}/${COLLECTION.listing}/${party.split('/').at(-1)}`);
			await t.events.reconcileCalendarCopies(venue.space);
			const [block] = await t.venues.blocks(venue.space);
			await t.venues.unblock(owner, venue.space, block.rkey);
			// The hourly run, which writes only what differs.
			await t.events.reconcileCalendarCopies();
			await t.events.reconcileCalendarCopies();

			const log = await attributionsIn(t.core, party);

			const entries = log.flatMap(({ identity, entry }) =>
				entry.record === copy
					? [{ identity, action: entry.action, author: entry.author, staff: entry.staff, cid: entry.cid }]
					: []
			);

			// Oldest first: what the venue did (confirming it, then the block) is the root's, like its upkeep after.
			expect(entries).toEqual([
				{ identity: party, action: 'create', author: ROOT, staff: true, cid: expect.any(String) },
				{ identity: party, action: 'update', author: HOST, staff: undefined, cid: expect.any(String) },
				{ identity: party, action: 'delete', author: ROOT, staff: true, cid: undefined },
				{ identity: party, action: 'create', author: ROOT, staff: true, cid: expect.any(String) }
			]);
			// So the party's space never says who at the venue did, hidden there or not (ADR 0014), and the audit log does.
			expect(JSON.stringify(log)).not.toContain(OWNER);
			await t.audit.idle();
			expect((await t.audit.list({ actor: OWNER })).map(({ action }) => action).toSorted()).toEqual([
				'event.approve',
				'page.update',
				'venue.block',
				'venue.unblock'
			]);
		});

		it("leaves a party's copies as they are while its space can't be read, and keeps the other parties' in step", async () => {
			const other = await t.parties.start(host, { basics: { name: 'Day Shift' }, avatar: 'keep', publish: true });
			const unread = await t.events.create(host, party, input());
			const read = await t.events.create(host, other, input({ name: 'Day Opening' }));
			const { logger, notes } = writtenLog();
			t.core.logger = logger;

			// Both nights end waiting for the venue, so neither should keep its copy.
			vi.setSystemTime(new Date('2026-12-06T05:00:00Z'));
			t.net.spacesDown.add(party);
			expect(await t.events.reconcileCalendarCopies()).toBe(1);
			expect(copyOf(unread)).toBeDefined();
			expect(copyOf(read)).toBeUndefined();
			expect(notes()).toContainEqual(
				expect.objectContaining({
					level: 'warn',
					message: "could not read a party's events to keep their calendar copies",
					party
				})
			);

			t.net.spacesDown.clear();
			expect(await t.events.reconcileCalendarCopies()).toBe(1);
			expect(copyOf(unread)).toBeUndefined();
		});

		it('never gives a private event one', async () => {
			const uri = await t.events.create(host, party, input({ audience: 'private' }));

			await t.events.resetLink(host, uri);
			await t.events.update(host, uri, {
				...input({ audience: 'private', name: 'Winter Closing' }),
				swap: stored(uri).cid
			});
			expect([...t.net.records.keys()].filter((record) => record.includes(CALENDAR_EVENT))).toEqual([]);
		});
	});

	describe('pictures', () => {
		const copyOf = (uri: string) => t.net.records.get(`${ROOT}|${CALENDAR_EVENT}|${uri.split('/').at(-1)}`)?.value;

		const upload = (width: number, height: number, seed: string) => ({
			bytes: pngBytes(width, height, seed),
			mimeType: 'image/png',
			width,
			height
		});

		const cidOf = (picture: EventMedia) => picture.content.ref.$link;

		// SAFETY: each test reads an event it made.
		const mediaOf = async (uri: string) => (await t.events.get(uri))!.record.media ?? [];

		it('writes a flyer, a header and a thumbnail into the event and its calendar copy, with alt and size', async () => {
			const uri = await t.events.create(host, party, {
				...input(),
				media: [
					{ role: 'flyer', alt: 'The flyer: Winter Opening in white on black', upload: upload(1080, 1350, 'flyer') },
					{ role: 'header', alt: 'The room from the booth', upload: upload(1500, 1000, 'header') },
					{ role: 'thumbnail', upload: upload(600, 600, 'thumbnail') }
				]
			});

			const media = [
				{
					content: expect.objectContaining({ $type: 'blob', mimeType: 'image/png' }),
					role: 'flyer',
					alt: 'The flyer: Winter Opening in white on black',
					aspect_ratio: { width: 1080, height: 1350 }
				},
				{
					content: expect.objectContaining({ $type: 'blob' }),
					role: 'header',
					alt: 'The room from the booth',
					aspect_ratio: { width: 1500, height: 1000 }
				},
				// Decorative, so without alt text.
				{
					content: expect.objectContaining({ $type: 'blob' }),
					role: 'thumbnail',
					aspect_ratio: { width: 600, height: 600 }
				}
			];

			expect(stored(uri).value.media).toEqual(media);
			expect(copyOf(uri)?.media).toEqual(media);
			expect(() => validateRecord(CALENDAR_EVENT, copyOf(uri)!)).not.toThrow();
			// The root uploaded each, since the copy is in its repo.
			expect((await mediaOf(uri)).map((picture) => t.net.blobHolders.get(cidOf(picture)))).toEqual(
				Array.from({ length: 3 }, () => new Set([ROOT]))
			);
		});

		it('rewrites both on an edit: kept ones by CID with new words, a removed one gone, one it never held skipped', async () => {
			const uri = await t.events.create(host, party, {
				...input(),
				media: [
					{ role: 'flyer', alt: 'The flyer', upload: upload(1080, 1350, 'flyer') },
					{ role: 'header', alt: 'The room', upload: upload(1500, 1000, 'header') }
				]
			});

			const [flyer, header] = (await mediaOf(uri)).map(cidOf);

			await t.events.update(host, uri, {
				...input(),
				media: [
					{ role: 'header', alt: 'The room at six', keep: header },
					{ role: 'flyer', keep: 'bafynotheld' }
				],
				swap: stored(uri).cid
			});

			const media = [
				{
					content: expect.objectContaining({ ref: { $link: header } }),
					role: 'header',
					alt: 'The room at six',
					aspect_ratio: { width: 1500, height: 1000 }
				}
			];

			expect(stored(uri).value.media).toEqual(media);
			expect(copyOf(uri)?.media).toEqual(media);
			expect(JSON.stringify(copyOf(uri))).not.toContain(flyer);

			// Removing the last leaves neither with any.
			await t.events.update(host, uri, { ...input(), media: [], swap: stored(uri).cid });
			expect(stored(uri).value.media).toBeUndefined();
			expect(copyOf(uri)?.media).toBeUndefined();
		});

		it("keeps a private event's pictures in the party's space only", async () => {
			const uri = await t.events.create(host, party, {
				...input({ audience: 'private' }),
				media: [{ role: 'flyer', alt: 'The flyer', upload: upload(1080, 1350, 'flyer') }]
			});

			expect(stored(uri).value.media).toEqual([expect.objectContaining({ role: 'flyer', alt: 'The flyer' })]);
			expect([...t.net.records.keys()].filter((record) => record.includes(CALENDAR_EVENT))).toEqual([]);
		});
	});

	describe('read from the spaces', () => {
		/** Writes `record` into `space` as `repo`, the way another app writing to the space would. */
		const written = (repo: string, space: string, collection: string, rkey: string, record: JsonRecord) =>
			t.net.client(repo).putSpaceRecord({ space, collection, rkey, record });

		it("shows an edit another app wrote to the party's space on the next read, and lists only the root's valid events", async () => {
			const uri = await t.events.create(host, party, input());
			const draft = await t.events.create(host, party, bare);
			const later = await t.events.create(host, party, input({ date: '2026-12-12', name: 'Winter Closing' }));
			const { logger, notes } = writtenLog();
			t.core.logger = logger;

			await written(ROOT, party, COLLECTION.event, uri.split('/').at(-1)!, {
				...stored(uri).value,
				name: 'Winter Opening Night'
			});
			// Someone else's record in the collection, and one of the root's that isn't an event, are no events.
			t.net.spaces.get(party)?.members.set(DOOR, { read: true, write: true });
			await written(DOOR, party, COLLECTION.event, '3e2', stored(uri).value);
			await written(ROOT, party, COLLECTION.event, '3e3', { name: '' });

			expect((await t.events.get(uri))?.record.name).toBe('Winter Opening Night');
			expect((await t.events.ofParty(party)).map((event) => [event.uri, event.record.name])).toEqual([
				[uri, 'Winter Opening Night'],
				[later, 'Winter Closing'],
				[draft, 'Winter Opening']
			]);
			expect(await t.events.get(`${party}/${DOOR}/${COLLECTION.event}/3e2`)).toBeNull();
			expect(await t.events.get(`${party}/${ROOT}/${COLLECTION.event}/3e3`)).toBeNull();
			expect(notes()).toContainEqual(
				expect.objectContaining({
					level: 'warn',
					message: 'leaving out an event record that is not valid',
					uri: `${party}/${ROOT}/${COLLECTION.event}/3e3`
				})
			);
		});

		it('names no event outside a party space under the root', async () => {
			const rkey = (await t.events.create(host, party, input())).split('/').at(-1)!;
			const { skey } = parseSpaceUri(party)!;

			for (const uri of [
				`${party.replace(ROOT, 'did:plc:other')}/${ROOT}/${COLLECTION.event}/${rkey}`,
				`${venue.space}/${ROOT}/${COLLECTION.event}/${rkey}`,
				`${party}/${ROOT}/${COLLECTION.party}/${rkey}`,
				`at://${ROOT}/${COLLECTION.event}/${rkey}`,
				`${party}/${ROOT}/${COLLECTION.event}/${skey}x`
			])
				expect(await t.events.get(uri)).toBeNull();
		});

		it("reads it as Confirmed from the root's approval in the venue's space, and never from anyone else's", async () => {
			const uri = await t.events.create(host, party, input());

			const approval = {
				$type: COLLECTION.venueApproval,
				event: uri,
				approvedBy: OWNER,
				createdAt: '2026-11-13T12:00:00Z'
			};

			t.net.spaces.get(venue.space)?.members.set(OWNER, { read: true, write: true });

			await written(OWNER, venue.space, COLLECTION.venueApproval, '3a1', approval);
			await written(ROOT, venue.space, COLLECTION.venueApproval, '3a2', { event: uri });
			expect(await t.events.get(uri)).toMatchObject({ approved: false, standing: { confirmed: false } });

			await written(ROOT, venue.space, COLLECTION.venueApproval, '3a3', approval);
			expect(await t.events.get(uri)).toMatchObject({ approved: true, standing: { confirmed: true } });
			expect(await t.events.ofParty(party)).toMatchObject([{ uri, approved: true, standing: { confirmed: true } }]);
			// So approving again writes nothing more.
			await t.events.approve(await t.viewer(OWNER), uri);
			expect(approvalsIn(venue.space)).toEqual(['3a2', '3a3']);
		});

		it("reads a private event's link token from its record in the party's space, to check a link", async () => {
			const uri = await t.events.create(host, party, input({ audience: 'private' }));

			await t.events.resetLink(host, uri);
			const token = (await t.events.get(uri))?.record.linkToken ?? '';
			expect(token).toMatch(/^[\w-]{43}$/);
			expect(await t.events.open(uri, token)).toMatchObject({ uri });
		});

		it("fails as unavailable while the party's space or its venue's can't be read", async () => {
			const uri = await t.events.create(host, party, input());

			t.net.spacesDown.add(party);
			await expect(t.events.get(uri)).rejects.toBeInstanceOf(SpaceUnavailableError);
			await expect(t.events.ofParty(party)).rejects.toBeInstanceOf(SpaceUnavailableError);
			await expect(t.events.open(uri, null)).rejects.toBeInstanceOf(SpaceUnavailableError);

			t.net.spacesDown.clear();
			t.net.spacesDown.add(venue.space);
			await expect(t.events.get(uri)).rejects.toMatchObject({ space: venue.space, status: 503 });
		});
	});

	describe('at the venue', () => {
		it('lists it at once waiting for the venue by default, and Confirmed once someone with venue.approve approves', async () => {
			const uri = await t.events.create(host, party, input());

			expect(await t.events.get(uri)).toMatchObject({ approved: false, standing: { listed: true, confirmed: false } });
			expect((await t.events.waiting(venue.space)).map((event) => event.uri)).toEqual([uri]);

			await expect(t.events.approve(host, uri)).rejects.toBeInstanceOf(ForbiddenError);
			await t.events.approve(await t.viewer(BOOKER), uri);

			expect(await t.events.get(uri)).toMatchObject({ approved: true, standing: { listed: true, confirmed: true } });
			expect(await t.events.waiting(venue.space)).toEqual([]);
			expect(approvalsIn(venue.space).map((rkey) => approvalOf(rkey))).toEqual([
				expect.objectContaining({ event: uri, approvedBy: BOOKER })
			]);
			expect(await audited('event.approve')).toEqual([
				{ actorRole: 'member', summary: 'Confirmed Winter Opening', changes: [] }
			]);

			// Approving again changes nothing.
			await t.events.approve(await t.viewer(OWNER), uri);
			expect(approvalsIn(venue.space)).toHaveLength(1);
			await expect(t.events.approve(await t.viewer(OWNER), `${uri}x`)).rejects.toBeInstanceOf(NotFoundError);
		});

		it('lists an event only once Confirmed under Venue approves', async () => {
			await t.venues.setApproval(await t.viewer(OWNER), venue.space, 'approval');
			const uri = await t.events.create(host, party, input());

			expect((await t.events.get(uri))?.standing).toEqual({ listed: false, confirmed: false });
			await t.events.approve(await t.viewer(OWNER), uri);
			expect((await t.events.get(uri))?.standing).toEqual({ listed: true, confirmed: true });
		});

		it('never confirms an event from a blocked party, which looks like one still waiting for the venue', async () => {
			await t.venues.block(
				await t.viewer(OWNER),
				venue.space,
				`at://${ROOT}/${COLLECTION.listing}/${party.split('/').at(-1)}`
			);
			const uri = await t.events.create(host, party, input());
			const waiting = (await t.events.get(uri))?.standing;

			await t.events.approve(await t.viewer(OWNER), uri);

			expect((await t.events.get(uri))?.standing).toEqual(waiting);
			expect(waiting).toEqual({ listed: true, confirmed: false });
		});

		it('never confirms an event with a blocked performer on the lineup', async () => {
			await t.venues.block(await t.viewer(OWNER), venue.space, act);
			const uri = await t.events.create(host, party, input({ lineup: [{ performer: act }] }));

			await t.events.approve(await t.viewer(OWNER), uri);

			expect((await t.events.get(uri))?.standing).toEqual({ listed: true, confirmed: false });
		});

		it('leaves cancelled and past events out of what is waiting for the venue', async () => {
			const cancelled = await t.events.create(host, party, input());
			await t.events.cancel(host, cancelled, stored(cancelled).cid);
			await t.events.create(host, party, input({ date: '2026-11-01' }));
			const next = await t.events.create(host, party, input({ date: '2026-11-20' }));
			const later = await t.events.create(host, party, input({ date: '2027-01-09' }));

			expect((await t.events.waiting(venue.space)).map((event) => event.uri)).toEqual([next, later]);
		});

		it('calls an event still waiting for the venue at 6:00 after its night never confirmed, off every list and closed to visitors', async () => {
			const waiting = await t.events.create(host, party, input({ date: '2026-11-13', end: undefined }));
			// Starting at 2:00, it's still the evening before's night, which ends the same morning.
			const late = await t.events.create(host, party, input({ date: '2026-11-14', start: '02:00', end: undefined }));
			const confirmed = await t.events.create(host, party, input({ date: '2026-11-13', end: undefined }));
			await t.events.approve(await t.viewer(OWNER), confirmed);
			const uris = async (events: Promise<{ uri: string }[]>) => (await events).map((event) => event.uri).toSorted();

			// 5:59 in Berlin.
			vi.setSystemTime(new Date('2026-11-14T04:59:00Z'));
			expect(await uris(t.events.waiting(venue.space))).toEqual([waiting, late].toSorted());
			expect(await uris(t.events.listed())).toEqual([waiting, late, confirmed].toSorted());
			expect(await t.events.get(waiting)).toMatchObject({ over: false, neverConfirmed: false });

			vi.setSystemTime(new Date('2026-11-14T05:00:00Z'));

			for (const uri of [waiting, late]) {
				expect(await t.events.get(uri)).toMatchObject({
					over: true,
					neverConfirmed: true,
					standing: { listed: false, confirmed: false }
				});
				expect(await t.events.open(uri, null)).toBeNull();
			}

			expect(await t.events.waiting(venue.space)).toEqual([]);
			expect(await t.events.listed()).toEqual([]);
			// Confirmed, it's just a past event, which still opens.
			expect(await t.events.open(confirmed, null)).toMatchObject({ over: true, neverConfirmed: false });
		});

		it("ends its night when the venue's nights end, which moves an event across the boundary", async () => {
			// 1:00 on Saturday: Friday's night, over at 6:00, until the venue's nights end at midnight.
			const late = await t.events.create(host, party, input({ date: '2026-11-14', start: '01:00', end: undefined }));

			// 6:30 in Berlin.
			vi.setSystemTime(new Date('2026-11-14T05:30:00Z'));
			expect(await t.events.get(late)).toMatchObject({ over: true });

			await t.venues.setNightEnds(await t.viewer(OWNER), venue.space, 0);
			expect(await t.venues.bySpace(venue.space)).toMatchObject({ nightEnds: 0 });
			expect(await t.events.get(late)).toMatchObject({ over: false });
			expect((await t.events.listed()).map((event) => event.uri)).toEqual([late]);

			// Midnight in Berlin.
			vi.setSystemTime(new Date('2026-11-14T23:00:00Z'));
			expect(await t.events.get(late)).toMatchObject({ over: true, neverConfirmed: true });
		});

		it("ends a venue-less draft's night on its own time zone's clock, and never calls a draft never confirmed", async () => {
			const zoned = (date: string) => ({ ...bare, date, start: '23:00', timeZone: 'America/New_York' });
			const past = await t.events.create(host, party, zoned('2026-11-12'));
			const tonight = await t.events.create(host, party, zoned('2026-11-13'));

			// 6:00 on 13 November in New York is 11:00 UTC, an hour before now; tonight's ends on the 14th.
			expect(await t.events.get(past)).toMatchObject({ over: true, neverConfirmed: false });
			expect(await t.events.get(tonight)).toMatchObject({ over: false, neverConfirmed: false });
		});

		it("finds what's listed from the root's calendar copies, and reads only events those copies name", async () => {
			const uri = await t.events.create(host, party, input());
			const rkey = uri.split('/').at(-1)!;
			const root = t.net.client(ROOT);
			const copy = t.net.records.get(`${ROOT}|${CALENDAR_EVENT}|${rkey}`)!.value;
			const listed = async (at?: string) => (await t.events.listed(at)).map((event) => event.uri);

			// Without its copy it isn't listed, until the upkeep writes the copy again.
			await root.deleteRecord({ collection: CALENDAR_EVENT, rkey });
			expect(await listed()).toEqual([]);
			expect(await t.events.reconcileCalendarCopies()).toBe(1);
			expect(await listed(venue.space)).toEqual([uri]);

			// The root's other calendar events: one without a start, one linking no party, one whose night is long over,
			// and one at no venue naming an event that isn't there.
			const page = (key: string) => [
				{ uri: `${PUBLIC_URL}/party/${parseSpaceUri(party)!.skey}/${key}/x`, name: 'Local Network' }
			];

			const { startsAt: _, ...unstarted } = copy;

			for (const [key, record] of [
				['3c1', { ...unstarted, uris: page('3c1') }],
				['3c2', { ...copy, uris: [] }],
				['3c3', { ...copy, startsAt: '2026-11-01T23:00:00+01:00', uris: page('3c3') }],
				['3c4', { ...copy, locations: [], uris: page('3c4') }]
			] satisfies [string, JsonRecord][])
				await root.putRecord({ collection: CALENDAR_EVENT, rkey: key, record });

			expect(await listed()).toEqual([uri]);
			expect(await listed(venue.space)).toEqual([uri]);
		});

		it("shows a venue's approvers what's waiting for it from every party, private events too", async () => {
			const admin = await t.viewer(ADMIN);
			const other = await t.parties.start(host, { basics: { name: 'Day Shift' }, avatar: 'keep', publish: true });
			const elsewhere = await t.venues.add(admin, { name: 'Berghain', address: { country: 'DE' }, geo: venue.geo });
			const later = await t.events.create(host, party, input({ date: '2026-12-12' }));
			const hidden = await t.events.create(host, other, input({ audience: 'private' }));
			await t.events.create(host, other, input({ venue: elsewhere.space }));
			await t.events.create(host, other, input({ publish: false }));

			expect((await t.events.waiting(venue.space)).map((event) => event.uri)).toEqual([hidden, later]);
			expect((await t.events.listed(venue.space)).map((event) => event.uri)).toEqual([later]);
		});

		it("fails the lists while the directory or a party's space can't be read, never showing them empty", async () => {
			await t.events.create(host, party, input());

			t.net.spacesDown.add(party);
			await expect(t.events.listed()).rejects.toBeInstanceOf(SpaceUnavailableError);
			await expect(t.events.waiting(venue.space)).rejects.toBeInstanceOf(SpaceUnavailableError);

			t.net.spacesDown.clear();
			vi.spyOn(t.directory, 'query').mockRejectedValue(new HappyViewError(503, 'down'));
			await expect(t.events.listed()).rejects.toBeInstanceOf(HappyViewError);
		});

		it("lists the other parties' events while one party's space can't be read, naming it and logging it once", async () => {
			const other = await t.parties.start(host, { basics: { name: 'Day Shift' }, avatar: 'keep', publish: true });
			const kept = await t.events.create(host, other, input({ name: 'Day Opening' }));
			await t.events.create(host, party, input());
			await t.events.create(host, party, input({ date: '2026-12-12' }));
			const { logger, notes } = writtenLog();
			t.core.logger = logger;
			t.net.spacesDown.add(party);

			const listedOut = new Set<string>();
			const waitingOut = new Set<string>();

			expect((await t.events.listed(undefined, listedOut)).map((event) => event.uri)).toEqual([kept]);
			expect((await t.events.waiting(venue.space, waitingOut)).map((event) => event.uri)).toEqual([kept]);
			expect([...listedOut]).toEqual([party]);
			expect([...waitingOut]).toEqual([party]);

			const left = notes().filter(({ message }) => message.startsWith("leaving a party's events out of a list"));
			// Once for each list, though the Shows list read both of its events.
			expect(left).toEqual([
				expect.objectContaining({ level: 'warn', party }),
				expect.objectContaining({ level: 'warn', party })
			]);
		});

		it("leaves out a party whose group account isn't active from every list, and one whose session is gone like one that's down", async () => {
			const other = await t.parties.start(host, { basics: { name: 'Day Shift' }, avatar: 'keep', publish: true });
			const kept = await t.events.create(host, other, input({ name: 'Day Opening' }));
			await t.events.create(host, party, input());
			const group = parseSpaceUri(party)!.authority;
			const reader = t.core.spaceReader;
			const [list, get] = [reader.list.bind(reader), reader.get.bind(reader)];

			const failParty = (error: Error) => {
				vi.spyOn(reader, 'list').mockImplementation(async (query) => {
					if (query.space === party) throw error;

					return list(query);
				});
				vi.spyOn(reader, 'get').mockImplementation(async (query) => {
					if (query.space === party) throw error;

					return get(query);
				});
			};

			const uris = async (events: Promise<{ uri: string }[]>) => (await events).map((event) => event.uri);
			const unreadable = new Set<string>();

			failParty(new GroupInactiveError(group));
			// Without a set too, as a link preview card reads it.
			expect(await uris(t.events.listed())).toEqual([kept]);
			expect(await uris(t.events.waiting(venue.space, unreadable))).toEqual([kept]);
			expect(unreadable.size).toBe(0);

			failParty(new GroupDisconnectedError(group));
			await expect(t.events.listed()).rejects.toBeInstanceOf(GroupDisconnectedError);
			expect(await uris(t.events.waiting(venue.space, unreadable))).toEqual([kept]);
			expect([...unreadable]).toEqual([party]);

			// Another group's account is none of this party's.
			failParty(new GroupInactiveError('did:plc:another'));
			await expect(t.events.waiting(venue.space, new Set())).rejects.toBeInstanceOf(GroupInactiveError);
		});

		it("still fails a list while a venue's approvals can't be read, or a party's space is gone", async () => {
			await t.events.create(host, party, input());
			const unreadable = new Set<string>();

			t.net.spacesDown.add(venue.space);
			await expect(t.events.listed(undefined, unreadable)).rejects.toMatchObject({ space: venue.space });
			await expect(t.events.waiting(venue.space, unreadable)).rejects.toMatchObject({ space: venue.space });

			t.net.spacesDown.clear();
			// A deleted space is no host being down: its events aren't coming back.
			vi.spyOn(t.core.spaceReader, 'list').mockRejectedValue(new SpaceNotFoundError(party, true, null));
			await expect(t.events.waiting(venue.space, unreadable)).rejects.toBeInstanceOf(SpaceNotFoundError);
			expect(unreadable.size).toBe(0);
		});

		it('lists published public events soonest first by the instant they start, at a venue or anywhere', async () => {
			const admin = await t.viewer(ADMIN);

			const elsewhere = await t.venues.add(admin, {
				name: 'Nowadays',
				address: { country: 'US', locality: 'New York' },
				geo: { latitude: '40.7128', longitude: '-74.006' }
			});

			const owner = await t.viewer(OWNER);
			await t.sharedSpaces.addPerson(admin, elsewhere.space, { did: OWNER, role: 'owner' });
			await t.venues.setApproval(owner, elsewhere.space, 'approval');
			// 20:00 in New York is 2:00 in Berlin, after Tresor's 23:00, though it sorts first as text.
			const newYork = await t.events.create(host, party, input({ venue: elsewhere.space, start: '20:00' }));
			const berlin = await t.events.create(host, party, input());
			const cancelled = await t.events.create(host, party, input({ date: '2026-12-12' }));
			await t.events.cancel(host, cancelled, stored(cancelled).cid);
			await t.events.create(host, party, input({ audience: 'private' }));
			await t.events.create(host, party, input({ publish: false }));
			// Under Venue approves, waiting for the venue isn't listed.
			await t.events.create(host, party, input({ venue: elsewhere.space, date: '2026-12-06' }));
			await t.events.approve(owner, newYork);

			expect((await t.events.listed()).map((event) => event.uri)).toEqual([berlin, newYork, cancelled]);
			expect((await t.events.listed(venue.space)).map((event) => event.uri)).toEqual([berlin, cancelled]);
		});
	});
});
