import { afterEach, beforeEach, expect, it } from 'vitest';
import { parseSpaceRecordUri, parseSpaceUri } from '#lib/server/atproto/spaces.ts';
import type { EventInput } from '#lib/server/services/events.ts';
import type { VenueView } from '#lib/server/services/venues.ts';
import { createTestServices } from '#lib/server/testing/core.ts';
import { pngBytes } from '#lib/server/testing/images.ts';
import { callRoute, loadRoute } from '#lib/testing/route-event.ts';
import type { Flags } from '#lib/types.ts';
import { load } from '../../../[...rest]/+page.server.ts';
import type { PageServerData } from '../../../[...rest]/$types';
import { GET } from './+server.ts';

const ADMIN = 'did:plc:admin';

const HOST = 'did:plc:host';

const STRANGER = 'did:plc:stranger';

let t: Awaited<ReturnType<typeof createTestServices>>;

let party: string;

let key: string;

let venue: VenueView;

const on: Partial<Flags> = { spacePages: true };

const app = () => ({ ...t, config: { publicUrl: 'https://localnetwork.test' } });

beforeEach(async () => {
	t = await createTestServices({ admins: [ADMIN] });
	party = await t.parties.start(await t.viewer(HOST), {
		basics: { name: 'Night Shift' },
		avatar: 'keep',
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
	await t.audit.idle();
	await t.db.destroy();
});

/** Makes a published event with a flyer, and gives back its key. */
const make = async (audience: EventInput['audience']) => {
	const bytes = pngBytes(1080, 1350, 'flyer');

	const uri = await t.events.create(await t.viewer(HOST), party, {
		name: 'Winter Opening',
		date: '2099-12-05',
		start: '23:00',
		venue: venue.space,
		audience,
		publish: true,
		media: [{ role: 'flyer', alt: 'The flyer', upload: { bytes, mimeType: 'image/png', width: 1080, height: 1350 } }]
	});

	return parseSpaceRecordUri(uri)!.rkey;
};

/** The event page's pictures, opened at `path` by `did`. */
const pictures = async (did: string | null, path: string) =>
	(
		await loadRoute<PageServerData>(load, {
			app: app(),
			viewer: did ? await t.viewer(did) : null,
			url: path,
			params: { key, rest: path.split('?')[0].split('/').slice(3).join('/') },
			flags: on
		})
	).event!.media;

/** What fetching `src` answers `did` with, or the error it throws. */
const fetched = async (did: string | null, src: string) => {
	const url = new URL(src, 'https://localnetwork.test');
	const [, , partyKey, rkey, , cid] = url.pathname.split('/');

	return callRoute(GET, {
		app: app(),
		viewer: did ? await t.viewer(did) : null,
		url: `${url.pathname}${url.search}`,
		params: { key: partyKey, rkey, cid },
		flags: on
	});
};

it("serves a listed event's flyer to anyone, whole and cached for good", async () => {
	const rkey = await make('public');
	const [flyer] = await pictures(null, `/party/${key}/${rkey}/winter-opening`);

	expect(flyer).toEqual({
		cid: expect.any(String),
		src: `/party/${key}/${rkey}/image/${flyer.cid}`,
		role: 'flyer',
		alt: 'The flyer',
		width: 1080,
		height: 1350
	});

	const response = await fetched(null, flyer.src);

	expect(response.headers.get('content-type')).toBe('image/png');
	expect(response.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
	expect(new Uint8Array(await response.arrayBuffer())).toEqual(pngBytes(1080, 1350, 'flyer'));
	// Only a picture the event holds.
	await expect(fetched(null, flyer.src.replace(flyer.cid, 'bafkreinotheld'))).rejects.toMatchObject({ status: 404 });
});

it("serves a private event's pictures only behind its link, uncached, and to its people", async () => {
	const rkey = await make('private');
	const { linkToken } = (await t.events.get(`${party}/${t.core.rootDid}/computer.localnetwork.event/${rkey}`))!.record;
	const [flyer] = await pictures(null, `/party/${key}/${rkey}/winter-opening?t=${linkToken}`);

	expect(flyer.src).toBe(`/party/${key}/${rkey}/image/${flyer.cid}?t=${linkToken}`);
	expect((await fetched(null, flyer.src)).headers.get('cache-control')).toBe('private, no-store');
	await expect(fetched(STRANGER, flyer.src.split('?')[0])).rejects.toMatchObject({ status: 404 });
	await expect(fetched(null, `${flyer.src.split('?')[0]}?t=wrong`)).rejects.toMatchObject({ status: 404 });

	// Its people open the page without the token, so theirs carry none.
	const [own] = await pictures(HOST, `/party/${key}/${rkey}/winter-opening`);

	expect(own.src).toBe(flyer.src.split('?')[0]);
	expect(await fetched(HOST, own.src)).toBeInstanceOf(Response);
});

it("answers 404 for no event, and 502 when the party's space can't give the picture", async () => {
	const rkey = await make('public');
	const [flyer] = await pictures(null, `/party/${key}/${rkey}/winter-opening`);

	await expect(fetched(HOST, flyer.src.replace(rkey, 'not-an-event'))).rejects.toMatchObject({ status: 404 });

	t.net.blobs.delete(flyer.cid);
	await expect(fetched(null, flyer.src)).rejects.toMatchObject({ status: 502 });

	// An app that reads no space blobs has none to give.
	t.core.fetchSpaceBlob = undefined;
	await expect(fetched(null, flyer.src)).rejects.toMatchObject({ status: 404 });
});
