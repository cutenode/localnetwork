import { type HttpError, isHttpError, isRedirect, type Redirect } from '@sveltejs/kit';
import { imageSize } from 'image-size';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultCover, groundOf } from '#lib/cover/render.ts';
import SpaceCard from '#lib/og/cards/SpaceCard.svelte';
import { CARD, SERVED } from '#lib/og/style.ts';
import { COLLECTION } from '#lib/nsid.ts';
import { parseSpaceRecordUri, parseSpaceUri, spaceRecordUri } from '#lib/server/atproto/spaces.ts';
import { eventView } from '#lib/server/event-page.ts';
import { silentLogger } from '#lib/server/logger.ts';
import { coverImage, performerAvatar } from '#lib/server/og/cards.ts';
import { eventCard as eventCardText, eventCardProps } from '#lib/server/og/event-card.ts';
import { MAX_CARD_BYTES, renderCard } from '#lib/server/og/render.ts';
import { cards } from '#lib/server/og/serve.ts';
import { performerUri } from '#lib/server/performer-uri.ts';
import type { EventInput } from '#lib/server/services/events.ts';
import type { VenueView } from '#lib/server/services/venues.ts';
import { SpaceUnavailableError } from '#lib/server/sync/space-reader.ts';
import { createTestServices, ROOT } from '#lib/server/testing/core.ts';
import { flagsOff } from '#lib/testing/flags.ts';
import type { Flags } from '#lib/types.ts';
import { GET as partyCard } from './party/[key]/[version].png/+server.ts';
import { GET as eventCard } from './party/[key]/[rkey]/[version].png/+server.ts';
import { GET as venueCard } from './venue/[key]/[version].png/+server.ts';

/** What a route answers: a response, or the HTTP error or redirect it throws. */
type Outcome = Response | HttpError | Redirect;

const ADMIN = 'did:plc:admin';

const HOST = 'did:plc:host';

const DJ = 'did:plc:dj';

const IMMUTABLE = 'public, max-age=31536000, immutable';

const DAILY = 'public, max-age=86400';

const PARTIAL = 'public, max-age=600';

/** A photo in two colors, split down the middle, so one drawn at another size has other pixels. */
const photo = async (size: number) => {
	const half = await sharp({ create: { width: size / 2, height: size, channels: 3, background: '#d95926' } })
		.png()
		.toBuffer();

	return sharp({ create: { width: size, height: size, channels: 3, background: '#5a5a70' } })
		.composite([{ input: half, left: 0, top: 0 }])
		.jpeg()
		.toBuffer();
};

let t: Awaited<ReturnType<typeof createTestServices>>;

let party: string;

let key: string;

let venue: VenueView;

/**
 * What `handler` answers an anonymous GET with, as a crawler asks, with spacePages on and the app's core replaced. Loops
 * are paused, as the cards test makes them.
 */
const get = async (
	handler: (event: never) => Response | Promise<Response>,
	params: Record<string, string>,
	{ flags = {}, core = t.core }: { flags?: Partial<Flags>; core?: typeof t.core } = {}
): Promise<Outcome> => {
	const locals = {
		app: { ...t, core },
		viewer: null,
		log: silentLogger,
		flags: { ...flagsOff, spacePages: true, pauseOgClips: true, ...flags }
	};

	try {
		// SAFETY: these routes read only params and locals, and the services are the app's own.
		return await handler({ params, locals } as never);
	} catch (cause) {
		if (isHttpError(cause) || isRedirect(cause)) return cause;
		throw cause;
	}
};

/** Where a card's current version is, from where an old one sends, and the version itself. */
const current = async (handler: Parameters<typeof get>[0], params: Record<string, string>) => {
	const sent = await get(handler, { ...params, version: 'old' });

	if (!isRedirect(sent)) throw new Error(`expected a redirect, got ${sent.status}`);

	return { location: sent.location, version: sent.location.split('/').at(-1)!.replace('.png', '') };
};

/** The card a route answered with, checked to be a PNG within every app's limits, and how long it may be kept. */
const card = async (outcome: Outcome) => {
	if (!(outcome instanceof Response)) throw new Error(`expected a card, got ${outcome.status}`);
	const png = new Uint8Array(await outcome.arrayBuffer());
	const { type, width, height } = imageSize(png);

	expect(type).toBe('png');
	expect([SERVED, CARD]).toContainEqual({ width, height });
	expect(png.byteLength).toBeLessThanOrEqual(MAX_CARD_BYTES);

	return { png, cacheControl: outcome.headers.get('cache-control') };
};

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

/** A core whose blobs don't load. */
const noBlobs = () => ({
	...t.core,
	fetchBlob: async () => {
		throw new Error('the PDS is down');
	}
});

beforeEach(async () => {
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(new Date('2026-11-13T12:00:00Z'));
	// Spaces made under a stopped clock can have the keys an earlier test's had, so its cards aren't kept for this one.
	cards.cache.clear();
	t = await createTestServices({ admins: [ADMIN], capable: [DJ] });
	party = await t.parties.start(await t.viewer(HOST), {
		basics: { name: 'Night Shift' },
		avatar: { upload: { bytes: await photo(300), mimeType: 'image/jpeg' } },
		publish: true
	});
	key = parseSpaceUri(party)!.skey;
	venue = await t.venues.add(await t.viewer(ADMIN), {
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

describe("a venue's", () => {
	it('draws its cover, address and next nights, cached for good at a hash of them that moves with its nights', async () => {
		await make();
		const { location, version } = await current(venueCard, { key: venue.skey });

		expect(location).toMatch(new RegExp(`^/og/venue/${venue.skey}/[0-9a-f]{24}\\.png$`));
		const { png, cacheControl } = await card(await get(venueCard, { key: venue.skey, version }));

		const expected = await renderCard(SpaceCard, {
			name: 'Tresor',
			kind: 'Venue',
			place: 'Berlin, DE',
			nights: [{ night: 'Sat 5 Dec', name: 'Winter Opening', with: 'Night Shift' }],
			picture: await coverImage(venue.skey, 216, 216)
		});

		expect(cacheControl).toBe(IMMUTABLE);
		expect(png).toEqual(expected);

		await make({ name: 'Second Night', date: '2026-12-12' });

		expect((await current(venueCard, { key: venue.skey })).location).not.toBe(location);
	});

	it("fails rather than draw part of its nights while a party's space can't be read, since a card is kept", async () => {
		await make();
		t.net.spacesDown.add(party);

		await expect(get(venueCard, { key: venue.skey, version: 'old' })).rejects.toBeInstanceOf(SpaceUnavailableError);
	});

	it("is a 404 for a venue that isn't there, and while spacePages is off", async () => {
		expect(await get(venueCard, { key: '3lfmissing', version: 'old' })).toMatchObject({ status: 404 });
		expect(await get(venueCard, { key: venue.skey, version: 'old' }, { flags: { spacePages: false } })).toMatchObject({
			status: 404
		});
	});
});

describe("a party's", () => {
	it('draws its picture and the nights anyone may see, cached for good at a hash of them', async () => {
		await make();
		await make({ name: 'Private Party', audience: 'private' });
		await make({ name: 'Draft Night', publish: false });
		const { location, version } = await current(partyCard, { key });

		expect(location).toMatch(new RegExp(`^/og/party/${key}/[0-9a-f]{24}\\.png$`));
		const { png, cacheControl } = await card(await get(partyCard, { key, version }));
		const { basics } = (await t.parties.bySpace(party))!;

		const expected = await renderCard(SpaceCard, {
			name: 'Night Shift',
			kind: 'Party',
			place: '',
			nights: [{ night: 'Sat 5 Dec', name: 'Winter Opening', with: 'Tresor' }],
			picture: await performerAvatar(t.core, { repo: ROOT, basics }, 216, { partial: false }, silentLogger)
		});

		expect(cacheControl).toBe(IMMUTABLE);
		expect(png).toEqual(expected);
	});

	it("is drawn without its picture when it doesn't load, and kept only ten minutes", async () => {
		const { version } = await current(partyCard, { key });

		expect((await card(await get(partyCard, { key, version }, { core: noBlobs() }))).cacheControl).toBe(PARTIAL);
	});

	it("is a 404 for a draft and a party that isn't there", async () => {
		const draft = await t.parties.start(await t.viewer(HOST), {
			basics: { name: 'Draft' },
			avatar: 'keep',
			publish: false
		});

		expect(await get(partyCard, { key: parseSpaceUri(draft)!.skey, version: 'old' })).toMatchObject({ status: 404 });
		expect(await get(partyCard, { key: '3lfmissing', version: 'old' })).toMatchObject({ status: 404 });
	});
});

describe("an event's", () => {
	/** The lineup: an act, a DJ with a picture, a DJ with no profile here, and one not on the site yet. */
	const lineup = async () => {
		await t.turnOn(HOST, 'performer');
		const host = await t.viewer(HOST);
		const act = await t.sharedSpaces.createAct(host, { form: 'duo', basics: { name: 'Crew' } });
		const { dj } = await t.unclaimedDjs.add(host, party, { name: 'DJ Ada', links: [] });

		await t.accounts.recordLogin({
			did: DJ,
			handle: 'dj.test',
			pdsUrl: null,
			grantedScope: '',
			spacesCapable: false,
			publicWrites: false
		});
		await t.profiles.save(await t.viewer(DJ), {
			basics: { name: 'Neon Tide' },
			avatar: { upload: { bytes: await photo(200), mimeType: 'image/jpeg' } },
			swap: null
		});

		return [
			{ performer: performerUri(ROOT, { kind: 'act', skey: parseSpaceUri(act)!.skey }) },
			{ performer: performerUri(ROOT, { kind: 'dj', did: DJ }) },
			{ performer: performerUri(ROOT, { kind: 'dj', did: 'did:plc:quiet' }) },
			{ performer: dj.uri }
		];
	};

	/**
	 * What the card of event `rkey` draws, as its route draws it, with the app's core replaced. Its props are checked
	 * rather than a second drawing of it: an event card takes about a second on a busy Mac, and two in one test ran past
	 * the time limit.
	 */
	const drawn = async (rkey: string, core = t.core) => {
		// SAFETY: what an event card reads of the app, these services are, as in get.
		const app: App.Locals['app'] = { ...t, core } as never;
		const shown = (await t.events.get(spaceRecordUri(party, ROOT, COLLECTION.event, rkey)))!;
		const view = await eventView(app, shown, null);
		const { props } = eventCardText('Night Shift', view)!;

		return eventCardProps(app, shown, { card: props, lineup: view.lineup }, { partial: false }, silentLogger);
	};

	/** What the card of event `rkey` should draw, with the DJ's picture or without. */
	const expected = async (rkey: string, withPicture: boolean) => {
		const { basics } = (await t.profiles.get(DJ))!.record;

		const picture =
			withPicture && (await performerAvatar(t.core, { repo: DJ, basics }, 52, { partial: false }, silentLogger));

		return {
			name: 'Winter Opening',
			party: 'Night Shift',
			night: 'Sat 5 Dec',
			place: 'Tresor, Berlin',
			cancelled: false,
			cover: { src: await coverImage(rkey, CARD.width, CARD.height), ground: groundOf(defaultCover(rkey)) },
			lineup: [
				{ name: 'Crew', avatar: null },
				{ name: '@dj.test', avatar: picture || null },
				{ name: 'did:plc:quiet', avatar: null },
				{ name: 'DJ Ada', avatar: null }
			]
		};
	};

	it('draws its cover, night, party, place and lineup with their pictures, kept a day at a hash of them', async () => {
		const rkey = await make({ lineup: await lineup() });
		const { location, version } = await current(eventCard, { key, rkey });

		expect(location).toMatch(new RegExp(`^/og/party/${key}/${rkey}/[0-9a-f]{24}\\.png$`));
		expect((await card(await get(eventCard, { key, rkey, version }))).cacheControl).toBe(DAILY);
		expect(await drawn(rkey)).toEqual(await expected(rkey, true));
	});

	it("leaves off the picture of a DJ whose account isn't active", async () => {
		const rkey = await make({ lineup: await lineup() });

		t.accountStatus.set(DJ, 'deactivated');

		expect(await drawn(rkey)).toEqual(await expected(rkey, false));
	});

	it("is kept only ten minutes when a picture on its lineup doesn't load", async () => {
		const rkey = await make({ lineup: await lineup() });
		const { version } = await current(eventCard, { key, rkey });

		expect((await card(await get(eventCard, { key, rkey, version }, { core: noBlobs() }))).cacheControl).toBe(PARTIAL);
	});

	it('draws an event with nobody on its lineup yet', async () => {
		const rkey = await make();
		const { version } = await current(eventCard, { key, rkey });

		expect((await card(await get(eventCard, { key, rkey, version }))).cacheControl).toBe(DAILY);
	});

	it("is a 404 for a private event, a draft, one that isn't there, and while spacePages is off", async () => {
		const answers = async (flags: Partial<Flags> = {}) =>
			Promise.all(
				[await make({ audience: 'private' }), await make({ publish: false }), '3lfmissing'].map(
					async (rkey) => (await get(eventCard, { key, rkey, version: 'old' }, { flags })).status
				)
			);

		expect(await answers()).toEqual([404, 404, 404]);
		expect(
			(await get(eventCard, { key, rkey: await make(), version: 'old' }, { flags: { spacePages: false } })).status
		).toBe(404);
	});

	it('is a 404, as its page is, once its night is over without the venue confirming it', async () => {
		const rkey = await make();
		const { version } = await current(eventCard, { key, rkey });

		vi.setSystemTime(new Date('2026-12-07T12:00:00Z'));

		expect(await get(eventCard, { key, rkey, version })).toMatchObject({ status: 404 });
	});
});

it("sends a venue's, a party's and an event's card to the site's while pauseOgCards is on", async () => {
	const rkey = await make();
	const paused = { flags: { pauseOgCards: true } };

	const sent = await Promise.all([
		current(venueCard, { key: venue.skey }).then(({ version }) => get(venueCard, { key: venue.skey, version }, paused)),
		current(partyCard, { key }).then(({ version }) => get(partyCard, { key, version }, paused)),
		current(eventCard, { key, rkey }).then(({ version }) => get(eventCard, { key, rkey, version }, paused))
	]);

	expect(
		sent.map((outcome) => [outcome.status, outcome instanceof Response && outcome.headers.get('location')])
	).toEqual([
		[302, '/og/site.png'],
		[302, '/og/site.png'],
		[302, '/og/site.png']
	]);
});
