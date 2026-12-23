import { XRPCError } from '@atproto/api';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { composeIntentUrl, isShareable, shareText } from '#lib/bluesky-share.page-only.ts';
import { SAVE_TOO_LARGE } from '#lib/events.ts';
import { CALENDAR_EVENT, CALENDAR_RSVP, COLLECTION } from '#lib/nsid.ts';
import { parseSpaceRecordUri, parseSpaceUri } from '#lib/server/atproto/spaces.ts';
import { performerUri } from '#lib/server/performer-uri.ts';
import type { EventInput } from '#lib/server/services/events.ts';
import type { VenueView } from '#lib/server/services/venues.ts';
import { createTestServices, ROOT } from '#lib/server/testing/core.ts';
import { pngBytes } from '#lib/server/testing/images.ts';
import { oversizedPost } from '#lib/server/testing/oversized.ts';
import { EVENT_STATUS } from '#lib/shows.ts';
import { callRoute, loadRoute, routeEvent } from '#lib/testing/route-event.ts';
import type { Flags } from '#lib/types.ts';
import { actions, load } from './+page.server.ts';
import type { PageServerData } from './$types';

const ADMIN = 'did:plc:admin';

const HOST = 'did:plc:host';

const DOOR = 'did:plc:door';

const DJ = 'did:plc:dj';

const STRANGER = 'did:plc:stranger';

let t: Awaited<ReturnType<typeof createTestServices>>;

let party: string;

let key: string;

let venue: VenueView;

const on: Partial<Flags> = { spacePages: true };

/** The services, with the DJ's handle resolving to them. */
const app = () => ({
	...t,
	geocoder: { enabled: false },
	config: { publicUrl: 'https://localnetwork.test' },
	identity: {
		resolveIdentifier: async (identifier: string) => {
			if (identifier === 'dj.test') return DJ;
			throw new Error(`no such handle ${identifier}`);
		}
	}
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

/** Makes an event in the party as its host, and gives back its key. */
const make = async (overrides: Partial<EventInput> = {}) =>
	parseSpaceRecordUri(await t.events.create(await t.viewer(HOST), party, input(overrides)))!.rkey;

const uriOf = (rkey: string) => `${party}/${ROOT}/${COLLECTION.event}/${rkey}`;

const stored = (rkey: string) => t.net.spaceRecords.get(`${party}|${ROOT}|${COLLECTION.event}|${rkey}`)!;

const paramsOf = (path: string) => ({
	key: path.split(/[/?]/)[2],
	rest: path.split('?')[0].split('/').slice(3).join('/')
});

const opened = async (did: string | null, path: string) =>
	loadRoute<PageServerData>(load, {
		app: app(),
		viewer: did ? await t.viewer(did) : null,
		url: path,
		params: paramsOf(path),
		flags: on
	});

const post = async (action: keyof typeof actions, did: string, path: string, form: Record<string, string | string[]>) =>
	callRoute(actions[action], {
		app: app(),
		viewer: await t.viewer(did),
		url: `${path}${path.includes('?') ? '&' : '?'}/${action}`,
		params: paramsOf(path),
		flags: on,
		form
	});

/** What the event page's form sends for the event as made, with `changes`. */
const form = (rkey: string, changes: Record<string, string | string[]> = {}) => ({
	cid: stored(rkey).cid,
	name: 'Winter Opening',
	description: '',
	venue: venue.space,
	date: '2026-12-05',
	start: '23:00',
	end: '06:00',
	tickets: '',
	audience: 'public',
	performer: '',
	setStart: '',
	setEnd: '',
	...changes
});

beforeEach(async () => {
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(new Date('2026-11-13T12:00:00Z'));
	t = await createTestServices({ admins: [ADMIN] });
	const admin = await t.viewer(ADMIN);
	party = await t.parties.start(await t.viewer(HOST), {
		basics: { name: 'Night Shift' },
		avatar: 'keep',
		publish: true
	});
	key = parseSpaceUri(party)!.skey;
	await t.sharedSpaces.addPerson(admin, party, { did: DOOR, role: 'door' });
	venue = await t.venues.add(admin, {
		name: 'Tresor',
		address: { country: 'DE', locality: 'Berlin' },
		geo: { latitude: '52.51', longitude: '13.42' }
	});
});

afterEach(async () => {
	vi.useRealTimers();
	await t.audit.idle();
	await t.db.destroy();
});

it('shows a published event to anyone at its own address under the party, waiting for the venue', async () => {
	const rkey = await make({ tickets: 'https://tickets.example/winter', description: 'Doors at eleven.' });
	const path = `/party/${key}/${rkey}/winter-opening`;

	const { headers, loadData } = routeEvent({ app: app(), url: path, params: paramsOf(path), flags: on });

	expect(await loadData<PageServerData>(load)).toEqual({
		editing: false,
		timeZones: [],
		version: stored(rkey).cid,
		status: 'listed',
		event: {
			name: 'Winter Opening',
			description: 'Doors at eleven.',
			startsAt: '2026-12-05T23:00:00+01:00',
			endsAt: '2026-12-06T06:00:00+01:00',
			tickets: 'https://tickets.example/winter',
			status: EVENT_STATUS.scheduled,
			rkey,
			audience: 'public',
			venue: { space: venue.space, skey: venue.skey, name: 'Tresor', locality: 'Berlin', country: 'DE' },
			timeZone: 'Europe/Berlin',
			confirmed: false,
			neverConfirmed: false,
			lineup: [],
			media: []
		},
		party: { name: 'Night Shift', href: `/party/${key}/night-shift` },
		link: null,
		rsvp: { going: 0, interested: 0, answer: null },
		meta: expect.objectContaining({ title: 'Winter Opening', description: 'Doors at eleven.', noindex: false })
	});
	expect(headers['cache-control']).toBe('public, max-age=60');
});

it("sends any other name, or none, on to the event's current one, keeping the link's token", async () => {
	const rkey = await make();

	await expect(opened(null, `/party/${key}/${rkey}`)).rejects.toMatchObject({
		status: 308,
		location: `/party/${key}/${rkey}/winter-opening`
	});
	await expect(opened(HOST, `/party/${key}/${rkey}/old-name?t=abc&edit`)).rejects.toMatchObject({
		status: 308,
		location: `/party/${key}/${rkey}/winter-opening?t=abc&edit`
	});
	// Anything that isn't one of the party's events is the party's own name.
	await expect(opened(null, `/party/${key}/3lzzzzzzzzzzz/winter-opening`)).rejects.toMatchObject({
		status: 308,
		location: `/party/${key}/night-shift`
	});
});

it('opens a private event only from its link, uncached, and hands its people the link', async () => {
	const rkey = await make({ audience: 'private' });
	const { linkToken } = (await t.events.get(uriOf(rkey)))!.record;
	const path = `/party/${key}/${rkey}/winter-opening`;

	await expect(opened(STRANGER, path)).rejects.toMatchObject({ status: 404 });
	await expect(opened(null, `${path}?t=wrong`)).rejects.toMatchObject({ status: 404 });

	const { headers, loadData } = routeEvent({
		app: app(),
		url: `${path}?t=${linkToken}`,
		params: paramsOf(path),
		flags: on
	});

	expect(await loadData<PageServerData>(load)).toMatchObject({
		status: 'private',
		link: null,
		meta: expect.objectContaining({ noindex: true, url: `https://localnetwork.test${path}` })
	});
	expect(headers['cache-control']).toBe('no-store');
	expect(await opened(HOST, path)).toMatchObject({ link: `https://localnetwork.test${path}?t=${linkToken}` });
	// Door staff open it as its people do, but don't run its events, so they aren't handed the link to pass on.
	expect(await opened(DOOR, path)).toMatchObject({ status: 'private', link: null });
});

it("shows a private event's images at addresses that carry its link, a decorative one without alt text", async () => {
	const upload = (width: number, height: number) => ({
		bytes: pngBytes(width, height, `${width}`),
		mimeType: 'image/png',
		width,
		height
	});

	const rkey = await make({
		audience: 'private',
		media: [
			{ role: 'flyer', alt: 'The flyer', upload: upload(1080, 1350) },
			{ role: 'thumbnail', upload: upload(600, 600) }
		]
	});

	const { linkToken, media = [] } = (await t.events.get(uriOf(rkey)))!.record;
	const [flyer, thumbnail] = media.map((picture) => picture.content.ref.$link);
	const path = `/party/${key}/${rkey}/winter-opening`;
	const imageAt = (cid?: string) => `/party/${key}/${rkey}/image/${cid}?t=${linkToken}`;

	expect((await opened(null, `${path}?t=${linkToken}`)).event?.media).toEqual([
		{ cid: flyer, src: imageAt(flyer), role: 'flyer', alt: 'The flyer', width: 1080, height: 1350 },
		{ cid: thumbnail, src: imageAt(thumbnail), role: 'thumbnail', alt: '', width: 600, height: 600 }
	]);
});

it("shares only the event's own address, never a token the visit carried", async () => {
	const shared = ({ meta }: { meta: PageServerData['meta'] }) =>
		new URL(composeIntentUrl(shareText(meta))).searchParams.get('text');

	const hidden = await make({ audience: 'private' });
	const { linkToken } = (await t.events.get(uriOf(hidden)))!.record;
	const path = `/party/${key}/${hidden}/winter-opening`;
	const opener = await opened(null, `${path}?t=${linkToken}`);

	// A private event isn't shareable at all; even if it were, the post would name the page without its token.
	expect(isShareable(opener.meta)).toBe(false);
	expect(shared({ meta: { ...opener.meta, noindex: false } })).toBe(`Winter Opening\nhttps://localnetwork.test${path}`);
	expect(shared(await opened(HOST, `${path}?t=${linkToken}`))).not.toContain(linkToken);

	const open = await make();
	const visit = await opened(null, `/party/${key}/${open}/winter-opening?t=stray`);

	expect(isShareable(visit.meta)).toBe(true);
	expect(shared(visit)).toBe(`Winter Opening\nhttps://localnetwork.test/party/${key}/${open}/winter-opening`);
});

it("keeps a draft to the party's people and staff, and opens its editor for those who run its events", async () => {
	const rkey = await make({ publish: false, date: undefined, start: undefined, end: undefined });
	const path = `/party/${key}/${rkey}/winter-opening`;

	await expect(opened(STRANGER, path)).rejects.toMatchObject({ status: 404 });
	await expect(opened(null, path)).rejects.toMatchObject({ status: 404 });

	expect(await opened(HOST, `${path}?edit`)).toMatchObject({
		subject: { kind: 'event', uri: uriOf(rkey) },
		can: expect.arrayContaining(['page.edit', 'events.manage']),
		role: 'owner',
		editing: true,
		status: 'draft',
		event: { startsAt: undefined, venue: expect.objectContaining({ name: 'Tresor' }) },
		meta: expect.objectContaining({ noindex: true })
	});
	// Door staff can't change it, so they see it as it is.
	const door = await opened(DOOR, `${path}?edit`);
	expect(door).toMatchObject({ role: 'owner', editing: false, status: 'draft' });
	expect(door.can).not.toContain('page.edit');
	expect(await opened(ADMIN, `${path}?edit`)).toMatchObject({ role: 'staff', editing: true });
});

it('names its lineup by handle and act, with set times on the venue clock', async () => {
	await t.turnOn(HOST, 'performer');

	const act = await t.sharedSpaces.createAct(await t.viewer(HOST), { form: 'duo', basics: { name: 'Crew' } });

	const actKey = parseSpaceUri(act)!.skey;
	await t.accounts.recordLogin({
		did: DJ,
		handle: 'dj.test',
		pdsUrl: null,
		grantedScope: '',
		spacesCapable: false,
		publicWrites: false
	});

	const rkey = await make({
		lineup: [
			{ performer: performerUri(ROOT, { kind: 'act', skey: actKey }), start: '23:00', end: '02:00' },
			{ performer: performerUri(ROOT, { kind: 'dj', did: DJ }) },
			{ performer: performerUri(ROOT, { kind: 'dj', did: 'did:plc:quiet' }) }
		]
	});

	// An act that has since left the site, as another app could have written it.
	const { record } = (await t.events.get(uriOf(rkey)))!;
	const gone = { performer: performerUri(ROOT, { kind: 'act', skey: '3gone' }) };
	await t.net.client(ROOT).putSpaceRecord({
		space: party,
		collection: COLLECTION.event,
		rkey,
		record: { ...record, lineup: [...(record.lineup ?? []), gone] }
	});

	expect((await opened(null, `/party/${key}/${rkey}/winter-opening`)).event?.lineup).toEqual([
		{ name: 'Crew', href: null, value: `/act/${actKey}/crew`, start: '23:00', end: '02:00' },
		{ name: '@dj.test', href: '/@dj.test', value: 'dj.test', start: undefined, end: undefined },
		{ name: 'did:plc:quiet', href: '/@did:plc:quiet', value: 'did:plc:quiet', start: undefined, end: undefined },
		{ name: 'Someone no longer here', href: null, value: '', start: undefined, end: undefined }
	]);
});

it.each(['deactivated', 'suspended', 'takendown', 'deleted'] as const)(
	'names a DJ whose account is %s without linking their profile',
	async (status) => {
		t.accountStatus.set(DJ, status);
		const rkey = await make({ lineup: [{ performer: performerUri(ROOT, { kind: 'dj', did: DJ }) }] });

		expect((await opened(null, `/party/${key}/${rkey}/winter-opening`)).event?.lineup).toEqual([
			{ name: DJ, href: null, value: DJ, start: undefined, end: undefined }
		]);
	}
);

it('names an unclaimed DJ by name and page, saves one by its page link, and credits their profile once claimed', async () => {
	// Arrange
	const host = await t.viewer(HOST);
	const { dj } = await t.unclaimedDjs.add(host, party, { name: 'DJ Ada', links: ['soundcloud.com/ada'] });
	const rkey = await make({ publish: false });
	const path = `/party/${key}/${rkey}/winter-opening`;
	const page = `/dj/${dj.rkey}/dj-ada`;

	// Act
	await expect(
		post('save', HOST, `${path}?edit`, form(rkey, { performer: page, setStart: '23:00' }))
	).rejects.toMatchObject({
		status: 303
	});
	const before = await opened(HOST, path);
	await t.accounts.recordLogin({
		did: DJ,
		handle: 'dj.test',
		pdsUrl: null,
		grantedScope: '',
		spacesCapable: false,
		publicWrites: false
	});
	await t.unclaimedDjs.markClaimed(dj.rkey, DJ);
	const after = await opened(HOST, path);

	// Assert
	expect(stored(rkey).value.lineup).toEqual([{ performer: dj.uri, startsAt: '2026-12-05T23:00:00+01:00' }]);
	expect(before.event?.lineup).toEqual([{ name: 'DJ Ada', href: page, value: page, start: '23:00', end: undefined }]);
	expect(after.event?.lineup).toEqual([
		{ name: '@dj.test', href: '/@dj.test', value: 'dj.test', start: '23:00', end: undefined }
	]);
});

it("hands the lineup editor the party's space, so hosts can add someone not on the site", async () => {
	const rkey = await make();

	expect((await opened(HOST, `/party/${key}/${rkey}/winter-opening?edit`)).party).toEqual({
		name: 'Night Shift',
		href: `/party/${key}/night-shift`,
		space: party
	});
});

it('says a save over what the server takes is too large, and keeps the event as it was', async () => {
	const rkey = await make();
	const before = stored(rkey).cid;
	const path = `/party/${key}/${rkey}/winter-opening?/save`;

	expect(
		await callRoute(actions.save, {
			app: app(),
			viewer: await t.viewer(HOST),
			url: path,
			params: paramsOf(path),
			flags: on,
			request: oversizedPost(path)
		})
	).toMatchObject({ status: 413, data: { error: SAVE_TOO_LARGE, reauth: false } });
	expect(stored(rkey).cid).toBe(before);
});

it('saves the event over the version it opened on, publishes a draft, and goes back to its view', async () => {
	const rkey = await make({ publish: false });
	const path = `/party/${key}/${rkey}/winter-opening?edit`;

	await t.turnOn(HOST, 'performer');

	const act = await t.sharedSpaces.createAct(await t.viewer(HOST), { form: 'duo', basics: { name: 'Crew' } });

	const actKey = parseSpaceUri(act)!.skey;

	await expect(
		post('save', HOST, path, {
			...form(rkey, { name: 'Winter Closing', audience: 'private', tickets: 'https://tickets.example/w' }),
			performer: ['@dj.test', '', `https://localnetwork.test/act/${actKey}/crew`],
			setStart: ['02:00', '', '23:00'],
			setEnd: ['', '', '02:00'],
			publish: 'on'
		})
	).rejects.toMatchObject({ status: 303, location: `/party/${key}/${rkey}/winter-opening` });

	expect(stored(rkey).value).toMatchObject({
		name: 'Winter Closing',
		audience: 'private',
		tickets: 'https://tickets.example/w',
		publishedAt: '2026-11-13T12:00:00.000Z',
		lineup: [
			{ performer: performerUri(ROOT, { kind: 'dj', did: DJ }), startsAt: '2026-12-06T02:00:00+01:00' },
			{
				performer: performerUri(ROOT, { kind: 'act', skey: actKey }),
				startsAt: '2026-12-05T23:00:00+01:00',
				endsAt: '2026-12-06T02:00:00+01:00'
			}
		]
	});
});

it('hands back the latest values when someone saved first, and the field a save was refused for', async () => {
	const rkey = await make({ description: 'Doors at eleven.' });
	const path = `/party/${key}/${rkey}/winter-opening?edit`;
	const before = stored(rkey).cid;

	await expect(post('save', HOST, path, form(rkey, { description: 'Doors at ten.' }))).rejects.toMatchObject({
		status: 303
	});

	expect(await post('save', HOST, path, form(rkey, { name: 'Winter Closing', cid: before }))).toMatchObject({
		status: 409,
		data: {
			conflict: {
				version: stored(rkey).cid,
				values: {
					name: 'Winter Opening',
					description: 'Doors at ten.',
					date: '2026-12-05',
					start: '23:00',
					end: '06:00',
					tickets: '',
					audience: 'public'
				}
			}
		}
	});
	expect(await post('save', HOST, path, form(rkey, { name: '' }))).toMatchObject({
		status: 400,
		data: { error: 'Give the event a name', field: { name: 'name' } }
	});
	expect(await post('save', HOST, path, form(rkey, { performer: ['', '@nobody.test'] }))).toMatchObject({
		status: 400,
		data: { error: "There's no account called nobody.test", field: { name: 'performer', row: 1 } }
	});
	expect(await post('save', DOOR, path, form(rkey, { name: 'Taken over' }))).toMatchObject({ status: 403 });
});

it('keeps a draft without a venue on its own time zone, which its editor lists and names', async () => {
	const rkey = await make({ venue: undefined, publish: false });
	const path = `/party/${key}/${rkey}/winter-opening`;

	// Nothing says where the party or its host are, so it starts on UTC.
	expect(stored(rkey).value).toMatchObject({ timeZone: 'UTC', startsAt: '2026-12-05T23:00:00Z' });
	expect(await opened(HOST, path)).toMatchObject({ event: { venue: null, timeZone: 'UTC' }, timeZones: [] });
	const { timeZones } = await opened(HOST, `${path}?edit`);
	expect(timeZones?.[0]).toBe('UTC');
	expect(timeZones).toContain('Europe/Berlin');

	const saving = { ...form(rkey), venue: '', timeZone: 'UTC', description: 'Doors at eleven.' };
	await expect(post('save', HOST, `${path}?edit`, saving)).rejects.toMatchObject({ status: 303 });
	expect(stored(rkey).value).toMatchObject({ timeZone: 'UTC', description: 'Doors at eleven.' });
});

it('asks how the times move when the draft goes onto another clock, and saves each answer', async () => {
	const rkey = await make({ venue: undefined, publish: false });
	const path = `/party/${key}/${rkey}/winter-opening?edit`;
	const toBerlin = { ...form(rkey), venue: '', timeZone: 'Europe/Berlin' };

	expect(await post('save', HOST, path, toBerlin)).toMatchObject({
		status: 400,
		data: {
			error: 'Pick which times to keep',
			field: { name: 'zoneChange', row: 0 },
			values: { timeZone: 'Europe/Berlin' },
			choice: {
				name: 'zoneChange',
				question:
					'The times move to Europe/Berlin. Keep 23:00 on its clock (23:00 Berlin), or keep the same moment (00:00 Berlin the next day)?',
				options: [
					{ value: 'clock', label: 'Keep 23:00 on its clock' },
					{ value: 'instant', label: 'Keep the same moment' }
				]
			}
		}
	});
	expect(stored(rkey).value).toMatchObject({ timeZone: 'UTC' });

	await expect(post('save', HOST, path, { ...toBerlin, zoneChange: 'instant' })).rejects.toMatchObject({ status: 303 });
	expect(stored(rkey).value).toMatchObject({
		timeZone: 'Europe/Berlin',
		startsAt: '2026-12-06T00:00:00+01:00',
		endsAt: '2026-12-06T07:00:00+01:00'
	});

	// Back to UTC, keeping 00:00 as entered on its clock this time.
	const toUtc = { ...form(rkey), venue: '', timeZone: 'UTC', date: '2026-12-06', start: '00:00', end: '07:00' };
	await expect(post('save', HOST, path, { ...toUtc, zoneChange: 'clock' })).rejects.toMatchObject({ status: 303 });
	expect(stored(rkey).value).toMatchObject({ timeZone: 'UTC', startsAt: '2026-12-06T00:00:00Z' });
});

it("asks when a picked venue is on another clock, and nothing when it's on the draft's", async () => {
	const rkey = await make({ venue: undefined, publish: false });
	const path = `/party/${key}/${rkey}/winter-opening?edit`;

	expect(await post('save', HOST, path, form(rkey))).toMatchObject({
		status: 400,
		data: { choice: { question: expect.stringMatching(/^The venue is in Europe\/Berlin\. Keep 23:00 on its clock/) } }
	});

	const berlin = { ...form(rkey), venue: '', timeZone: 'Europe/Berlin' };
	await expect(post('save', HOST, path, { ...berlin, zoneChange: 'clock' })).rejects.toMatchObject({ status: 303 });
	await expect(post('save', HOST, path, form(rkey))).rejects.toMatchObject({ status: 303 });
	expect(stored(rkey).value).toMatchObject({ venue: venue.space, startsAt: '2026-12-05T23:00:00+01:00' });
	expect(stored(rkey).value).not.toHaveProperty('timeZone');
});

it('cancels a published event over the version its page shows', async () => {
	const rkey = await make();
	const path = `/party/${key}/${rkey}/winter-opening`;
	const before = stored(rkey).cid;

	expect(await post('cancel', HOST, path, { cid: before })).toBeUndefined();
	expect(stored(rkey).value).toMatchObject({ status: EVENT_STATUS.cancelled });
	expect(await post('cancel', HOST, path, { cid: before })).toMatchObject({ status: 409 });
	expect(await post('cancel', DOOR, path, { cid: stored(rkey).cid })).toMatchObject({ status: 403 });
	await expect(post('cancel', HOST, `/party/${key}/night-shift`, { cid: before })).rejects.toMatchObject({
		status: 404
	});
});

it("resets a private event's link, so the old one stops opening it", async () => {
	const rkey = await make({ audience: 'private' });
	const path = `/party/${key}/${rkey}/winter-opening`;
	const { linkToken } = (await t.events.get(uriOf(rkey)))!.record;

	expect(await post('resetLink', HOST, path, {})).toBeUndefined();
	await expect(opened(null, `${path}?t=${linkToken}`)).rejects.toMatchObject({ status: 404 });
	expect(await post('resetLink', DOOR, path, {})).toMatchObject({ status: 403 });
	await expect(post('resetLink', HOST, `/party/${key}`, {})).rejects.toMatchObject({ status: 404 });
});

describe('Going and Interested', () => {
	it('lets anyone signed in answer a public event and take it back, with the page uncached for them', async () => {
		const rkey = await make();
		const path = `/party/${key}/${rkey}/winter-opening`;
		t.capable.add(STRANGER);

		expect(await post('rsvp', STRANGER, path, { answer: 'going' })).toBeUndefined();
		expect(await opened(STRANGER, path)).toMatchObject({ rsvp: { going: 1, interested: 0, answer: 'going' } });
		expect(await opened(null, path)).toMatchObject({ rsvp: { going: 1, interested: 0, answer: null } });

		expect(await post('rsvp', STRANGER, path, { answer: 'interested' })).toBeUndefined();
		expect(await opened(STRANGER, path)).toMatchObject({ rsvp: { going: 0, interested: 1, answer: 'interested' } });

		// Pressing the answer again sends none, and anything it doesn't know is none too.
		expect(await post('rsvp', STRANGER, path, { answer: '' })).toBeUndefined();
		expect(await post('rsvp', STRANGER, path, { answer: 'maybe' })).toBeUndefined();
		expect(await opened(STRANGER, path)).toMatchObject({ rsvp: { going: 0, interested: 0, answer: null } });

		const signedIn = routeEvent({
			app: app(),
			viewer: await t.viewer(STRANGER),
			url: path,
			params: paramsOf(path),
			flags: on
		});

		await signedIn.loadData<PageServerData>(load);
		expect(signedIn.headers['cache-control']).toBe('no-store');
	});

	it('answers nothing at the party itself', async () => {
		await expect(post('rsvp', HOST, `/party/${key}/night-shift`, { answer: 'going' })).rejects.toMatchObject({
			status: 404
		});
	});

	it('sends someone signed out to sign in first', async () => {
		const rkey = await make();
		const path = `/party/${key}/${rkey}/winter-opening`;

		const answering = callRoute(actions.rsvp, {
			app: app(),
			viewer: null,
			url: `${path}?/rsvp`,
			params: paramsOf(path),
			flags: on,
			form: { answer: 'going' }
		});

		await expect(answering).rejects.toMatchObject({
			status: 303,
			location: `/login?next=${encodeURIComponent(`${path}?/rsvp`)}`
		});
	});

	it('asks a session from before the app wrote RSVPs to sign in again, handing back its answer', async () => {
		const rkey = await make();
		const path = `/party/${key}/${rkey}/winter-opening`;
		t.capable.add(STRANGER);
		t.net.failWrites(
			STRANGER,
			1,
			new XRPCError(403, 'ScopeMissingError', `Missing required scope "repo:${CALENDAR_RSVP}"`)
		);

		expect(await post('rsvp', STRANGER, path, { answer: 'going' })).toMatchObject({
			status: 401,
			data: { error: "Sign in again to say you're going", reauth: true, values: { answer: 'going' } }
		});
		expect(await opened(STRANGER, path)).toMatchObject({ rsvp: { going: 0, answer: null } });
	});

	it('offers none on a private event, a draft or a cancelled one, and takes none there', async () => {
		const secret = await make({ audience: 'private' });
		const draft = await make({ publish: false });
		const cancelled = await make();
		await post('cancel', HOST, `/party/${key}/${cancelled}/winter-opening`, { cid: stored(cancelled).cid });

		for (const rkey of [secret, draft, cancelled]) {
			const path = `/party/${key}/${rkey}/winter-opening`;

			expect(await opened(HOST, path)).toMatchObject({ rsvp: null });
			expect(await post('rsvp', HOST, path, { answer: 'going' })).toMatchObject({
				status: 400,
				data: { error: "This event isn't taking answers" }
			});
		}
	});
});

it("lists the party's upcoming events: public ones for visitors, and drafts, private ones and ones never confirmed too for its people", async () => {
	const winter = await make();
	const hidden = await make({ name: 'Back Room', audience: 'private', date: '2026-12-12' });
	const draft = await make({ name: 'Spring', publish: false, date: undefined, start: undefined, end: undefined });
	const never = await make({ name: 'Last Week', date: '2026-11-01' });
	const past = await make({ name: 'Confirmed Last Week', date: '2026-11-02' });
	const owner = 'did:plc:owner';
	await t.sharedSpaces.addPerson(await t.viewer(ADMIN), venue.space, { did: owner, role: 'owner' });
	await t.events.approve(await t.viewer(owner), uriOf(past));
	const path = `/party/${key}/night-shift`;

	expect((await opened(STRANGER, path)).events).toEqual([
		{
			rkey: winter,
			href: `/party/${key}/${winter}/winter-opening`,
			name: 'Winter Opening',
			startsAt: '2026-12-05T23:00:00+01:00',
			status: EVENT_STATUS.scheduled,
			venue: 'Tresor',
			draft: false,
			private: false,
			neverConfirmed: false
		}
	]);
	expect(
		(await opened(DOOR, path)).events?.map(({ href, draft: isDraft, private: isPrivate, neverConfirmed }) => ({
			href,
			draft: isDraft,
			isPrivate,
			neverConfirmed
		}))
	).toEqual([
		{ href: `/party/${key}/${never}/last-week`, draft: false, isPrivate: false, neverConfirmed: true },
		{ href: `/party/${key}/${winter}/winter-opening`, draft: false, isPrivate: false, neverConfirmed: false },
		{ href: `/party/${key}/${hidden}/back-room`, draft: false, isPrivate: true, neverConfirmed: false },
		{ href: `/party/${key}/${draft}/spring`, draft: true, isPrivate: false, neverConfirmed: false }
	]);
	expect(await opened(HOST, path)).toMatchObject({ newEventHref: `/party/${key}/new` });
	expect(await opened(DOOR, path)).toMatchObject({ newEventHref: null });
});

it("keeps an event never confirmed to its party's people, marked, and a past confirmed one open to anyone", async () => {
	const never = await make({ date: '2026-11-01' });
	const path = `/party/${key}/${never}/winter-opening`;

	await expect(opened(STRANGER, path)).rejects.toMatchObject({ status: 404 });
	expect(await opened(DOOR, path)).toMatchObject({ event: { confirmed: false, neverConfirmed: true } });

	const past = await make({ date: '2026-11-02' });
	const owner = 'did:plc:owner';
	await t.sharedSpaces.addPerson(await t.viewer(ADMIN), venue.space, { did: owner, role: 'owner' });
	await t.events.approve(await t.viewer(owner), uriOf(past));

	expect(await opened(STRANGER, `/party/${key}/${past}/winter-opening`)).toMatchObject({
		event: { confirmed: true, neverConfirmed: false }
	});
});

it("previews a listed event with its card, and one never confirmed with the site's, out of search", async () => {
	const listed = await make();
	const never = await make({ date: '2026-11-01' });

	expect((await opened(null, `/party/${key}/${listed}/winter-opening`)).meta.image?.url).toMatch(
		new RegExp(`^https://localnetwork\\.test/og/party/${key}/${listed}/[0-9a-f]{24}\\.png$`)
	);
	expect((await opened(DOOR, `/party/${key}/${never}/winter-opening`)).meta).toMatchObject({
		image: { url: 'https://localnetwork.test/og/site.png' },
		noindex: true
	});
});

it("names a listed event's calendar copy and the hosts who joined themselves in its head, and describes it for search", async () => {
	const added = 'did:plc:added';
	await t.sharedSpaces.addPerson(await t.viewer(ADMIN), party, { did: added, role: 'cohost' });
	const rkey = await make({ tickets: 'https://tickets.example/winter' });
	const path = `/party/${key}/${rkey}/winter-opening`;

	const { loadData, locals } = routeEvent({ app: app(), url: path, params: paramsOf(path), flags: on });
	await loadData<PageServerData>(load);

	expect(locals).toMatchObject({
		crawlerHead: expect.stringContaining(
			`<meta name="at:alternate" content="at://${ROOT}/${CALENDAR_EVENT}/${rkey}" /><meta name="at:author" content="at://${HOST}" />`
		)
	});
	// The page outlives the copy once the event goes private, and staff added the cohost.
	expect(locals).toMatchObject({ crawlerHead: expect.not.stringMatching(/at:canonical|did:plc:added|did:plc:door/) });
	expect(locals).toMatchObject({
		crawlerHead: expect.stringContaining(
			`"@type":"MusicEvent","name":"Winter Opening","url":"https://localnetwork.test${path}","startDate":"2026-12-05T23:00:00+01:00"`
		)
	});
	expect(locals).toMatchObject({
		crawlerHead: expect.stringContaining(
			'"address":{"@type":"PostalAddress","addressLocality":"Berlin","addressCountry":"DE"}'
		)
	});
	expect(locals).toMatchObject({
		crawlerHead: expect.stringContaining('"offers":{"@type":"Offer","url":"https://tickets.example/winter"}')
	});
});

it('names no calendar copy for an event its venue lists only once it confirms, while it waits', async () => {
	const owner = 'did:plc:owner';
	await t.sharedSpaces.addPerson(await t.viewer(ADMIN), venue.space, { did: owner, role: 'owner' });
	await t.venues.setApproval(await t.viewer(owner), venue.space, 'approval');
	const rkey = await make();
	const path = `/party/${key}/${rkey}/winter-opening`;

	const { loadData, locals } = routeEvent({ app: app(), url: path, params: paramsOf(path), flags: on });
	expect((await loadData<PageServerData>(load)).meta.noindex).toBe(false);

	expect(locals).toMatchObject({ crawlerHead: expect.not.stringContaining('at:alternate') });
	expect(locals).toMatchObject({
		crawlerHead: expect.stringContaining(`<meta name="at:author" content="at://${HOST}" />`)
	});
});

it("gives a private event opened from its link, a draft and one never confirmed nothing in the head but the site's card", async () => {
	const secret = await make({ audience: 'private', description: 'Back room, ring twice.' });
	const { linkToken } = (await t.events.get(uriOf(secret)))!.record;
	const draft = await make({ publish: false });
	const never = await make({ date: '2026-11-01' });

	const head = async (did: string | null, rkey: string, query = '') => {
		const path = `/party/${key}/${rkey}/winter-opening${query}`;
		const viewer = did ? await t.viewer(did) : null;
		const { loadData, locals } = routeEvent({ app: app(), viewer, url: path, params: paramsOf(path), flags: on });
		const { meta } = await loadData<PageServerData>(load);

		return { meta, locals };
	};

	for (const shown of [await head(null, secret, `?t=${linkToken}`), await head(HOST, draft), await head(DOOR, never)]) {
		expect(shown.locals).not.toHaveProperty('crawlerHead');
		expect(shown.meta).toMatchObject({ noindex: true, image: { url: 'https://localnetwork.test/og/site.png' } });
		expect(shown.meta.url).not.toContain('?');
	}
});

it("says the event can't be read while its party's space is down, and shows it again once it's back", async () => {
	const rkey = await make();
	const path = `/party/${key}/${rkey}/winter-opening`;
	t.net.spacesDown.add(party);

	await expect(opened(STRANGER, path)).rejects.toMatchObject({
		space: party,
		status: 503,
		message: "This space can't be read right now. Try again in a few minutes."
	});

	t.net.spacesDown.delete(party);
	expect((await opened(STRANGER, path)).event).toMatchObject({ name: 'Winter Opening' });
});

describe("the party's upcoming events", () => {
	it('lists a draft without a venue yet to its people as at no venue', async () => {
		const rkey = await make({ venue: undefined, timeZone: 'Europe/Berlin', publish: false });

		expect((await opened(HOST, `/party/${key}/night-shift`)).events).toMatchObject([
			{ href: `/party/${key}/${rkey}/winter-opening`, venue: null, draft: true }
		]);
	});
});

describe('an event another app wrote', () => {
	it('shows no clock without a venue or time zone, and empties a row for an unclaimed DJ who is gone', async () => {
		const rkey = await make();
		const { record } = (await t.events.get(uriOf(rkey)))!;
		const { venue: _venue, timeZone: _timeZone, ...bare } = record;
		const gone = { performer: performerUri(ROOT, { kind: 'unclaimed', rkey: 'abcdefghijklm' }) };
		await t.net.client(ROOT).putSpaceRecord({
			space: party,
			collection: COLLECTION.event,
			rkey,
			record: { ...bare, lineup: [gone] }
		});

		const { event } = await opened(HOST, `/party/${key}/${rkey}/winter-opening`);

		expect(event).toMatchObject({
			venue: null,
			timeZone: null,
			lineup: [{ name: 'Someone no longer here', href: null, value: '', start: undefined, end: undefined }]
		});
	});
});
