import { type HttpError, isHttpError, isRedirect, type Redirect } from '@sveltejs/kit';
import { imageSize } from 'image-size';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import SpaceCard from '#lib/og/cards/SpaceCard.svelte';
import { CARD, SERVED } from '#lib/og/style.ts';
import { parseSpaceRecordUri, parseSpaceUri } from '#lib/server/atproto/spaces.ts';
import { silentLogger } from '#lib/server/logger.ts';
import { coverImage, performerAvatar } from '#lib/server/og/cards.ts';
import { MAX_CARD_BYTES, renderCard } from '#lib/server/og/render.ts';
import { cards } from '#lib/server/og/serve.ts';
import type { EventInput } from '#lib/server/services/events.ts';
import type { VenueView } from '#lib/server/services/venues.ts';
import { createTestServices, ROOT } from '#lib/server/testing/core.ts';
import { flagsOff } from '#lib/testing/flags.ts';
import type { Flags } from '#lib/types.ts';
import { GET as partyCard } from './party/[key]/[version].png/+server.ts';
import { GET as venueCard } from './venue/[key]/[version].png/+server.ts';

/** What a route answers: a response, or the HTTP error or redirect it throws. */
type Outcome = Response | HttpError | Redirect;

const ADMIN = 'did:plc:admin';

const HOST = 'did:plc:host';

const IMMUTABLE = 'public, max-age=31536000, immutable';

const PARTIAL = 'public, max-age=600';

const photo = (size: number) =>
	sharp({ create: { width: size, height: size, channels: 3, background: '#5a5a70' } })
		.jpeg()
		.toBuffer();

let t: Awaited<ReturnType<typeof createTestServices>>;

let party: string;

let key: string;

let venue: VenueView;

/** What `handler` answers an anonymous GET with, as a crawler asks, with spacePages on and the app's core replaced. */
const get = async (
	handler: (event: never) => Response | Promise<Response>,
	params: Record<string, string>,
	{ flags = {}, core = t.core }: { flags?: Partial<Flags>; core?: typeof t.core } = {}
): Promise<Outcome> => {
	const locals = {
		app: { ...t, core },
		viewer: null,
		log: silentLogger,
		flags: { ...flagsOff, spacePages: true, ...flags }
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
	t = await createTestServices({ admins: [ADMIN] });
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

it("sends a venue's and a party's card to the site's while pauseOgCards is on", async () => {
	await make();
	const paused = { flags: { pauseOgCards: true } };

	const sent = await Promise.all([
		current(venueCard, { key: venue.skey }).then(({ version }) => get(venueCard, { key: venue.skey, version }, paused)),
		current(partyCard, { key }).then(({ version }) => get(partyCard, { key, version }, paused))
	]);

	expect(
		sent.map((outcome) => [outcome.status, outcome instanceof Response && outcome.headers.get('location')])
	).toEqual([
		[302, '/og/site.png'],
		[302, '/og/site.png']
	]);
});
