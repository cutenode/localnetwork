import { afterEach, beforeEach, expect, it } from 'vitest';
import { COLLECTION } from '#lib/nsid.ts';
import type { ResolvedIdentity } from '#lib/server/atproto/identity.ts';
import { HappyViewClient } from '#lib/server/happyview/client.ts';
import { IndexedRepo } from '#lib/server/happyview/indexed.ts';
import { silentLogger } from '#lib/server/logger.ts';
import { ProfileService } from '#lib/server/services/profiles.ts';
import { createTestServices, ROOT } from '#lib/server/testing/core.ts';
import { callRoute } from '#lib/testing/route-event.ts';
import { GET } from './+server.ts';

const MARA = 'did:plc:mara';

/** The host of the party a test starts. */
const ADA = 'did:plc:ada';

/** Someone outside it. */
const LEE = 'did:plc:lee';

/** Staff. */
const STAFF = 'did:plc:staff';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

let t: Awaited<ReturnType<typeof createTestServices>>;

/** The CID of Mara's avatar. */
let avatar: string;

beforeEach(async () => {
	t = await createTestServices({ admins: [STAFF], flagOverrides: { spacePages: true } });
	const client = t.net.client(MARA);
	const image = await client.uploadBlob(PNG, 'image/png');
	avatar = image.ref.$link;

	await client.putRecord({
		collection: COLLECTION.profile,
		rkey: 'self',
		record: {
			$type: COLLECTION.profile,
			basics: { name: 'Mara Lind', avatar: image },
			createdAt: '2026-10-30T00:00:00.000Z',
			updatedAt: '2026-10-30T00:00:00.000Z'
		}
	});
});

afterEach(async () => {
	await t.audit.idle();
	await t.db.destroy();
});

/**
 * A PDS at https://pds.test serving its accounts' blobs from `getBlob` as `type`, the way a PDS does: everything the
 * fake network holds, which a test can take away.
 */
const pds =
	(type: string | null = 'image/png'): typeof fetch =>
	async (input) => {
		const url = new URL(input instanceof Request ? input.url : input);
		const blob = t.net.blobs.get(url.searchParams.get('cid') ?? '');
		// Answers the route's blob read from the PDS, which blob.ts's own ast-grep-ignore allows.
		// ast-grep-ignore: no-direct-pds-read
		const isGetBlob = url.origin === 'https://pds.test' && url.pathname === '/xrpc/com.atproto.sync.getBlob';

		if (!isGetBlob || !blob) return Response.json({ error: 'BlobNotFound' }, { status: 404 });

		return new Response(new Uint8Array(blob.bytes), { headers: type ? { 'content-type': type } : {} });
	};

/** The app, with every account's PDS at https://pds.test, reached through the guarded fetch `guarded`. */
const app = (guarded: typeof fetch = pds()) => ({
	...t,
	rootDid: ROOT,
	identity: {
		resolve: async (did: string): Promise<ResolvedIdentity> => ({
			did,
			handle: null,
			pds: 'https://pds.test',
			signingKey: 'did:key:z',
			kemKey: null
		}),
		fetch: guarded
	}
});

/** What the route answers for `did`'s blob `cid`, with its own fetch reaching the PDS as `fetch`. */
const avatarOf = (did: string, cid: string, appWith = app(), fetch: typeof globalThis.fetch = pds()) =>
	callRoute(GET, { app: appWith, params: { did, cid }, fetch });

it("serves a person's avatar from their PDS, cached for good", async () => {
	const response = await avatarOf(MARA, avatar);

	expect(response.status).toBe(200);
	expect(response.headers.get('content-type')).toBe('image/png');
	expect(response.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
	expect(new Uint8Array(await response.arrayBuffer())).toEqual(PNG);
});

it("serves a party's picture from the root's own PDS with the app's own fetch", async () => {
	const { ref } = await t.net.client(ROOT).uploadBlob(PNG, 'image/png');
	const nothing = async () => new Response(null, { status: 404 });
	const response = await avatarOf(ROOT, ref.$link, app(nothing));

	expect(new Uint8Array(await response.arrayBuffer())).toEqual(PNG);
});

it("is a 404 for what isn't a CID, a blob that isn't a person's avatar, or a person without a profile", async () => {
	// The root's PDS would answer anything, so only the check keeps an address that isn't a CID from reaching it.
	const anything = async () => new Response(PNG, { headers: { 'content-type': 'image/png' } });

	await expect(avatarOf(ROOT, 'not-a-cid', app(), anything)).rejects.toMatchObject({ status: 404 });
	await expect(avatarOf(MARA, 'not-a-cid')).rejects.toMatchObject({ status: 404 });
	// A picture of Mara's that her PDS would serve, but her profile doesn't name as her avatar.
	const flyer = await t.net.client(MARA).uploadBlob(new Uint8Array([...PNG, 1]), 'image/png');

	await expect(avatarOf(MARA, flyer.ref.$link)).rejects.toMatchObject({ status: 404 });
	await expect(avatarOf('did:plc:nobody', avatar)).rejects.toMatchObject({ status: 404 });
});

it("is a 404 while the directory can't say which avatar a person has", async () => {
	const down = new HappyViewClient({
		url: 'http://happyview.test',
		fetch: async () => new Response(null, { status: 503 })
	});

	const profiles = new ProfileService(t.core, new IndexedRepo(down, silentLogger, 0), t.sets);

	await expect(avatarOf(MARA, avatar, { ...app(), profiles })).rejects.toMatchObject({ status: 404 });
});

it("is a 404 when a person's PDS can't be reached", async () => {
	const unreachable = async () => {
		throw new TypeError('fetch failed');
	};

	await expect(avatarOf(MARA, avatar, app(unreachable))).rejects.toMatchObject({ status: 404 });
});

it("follows a person's PDS to where it stores their avatar, as Bluesky's send theirs to R2", async () => {
	const storing: typeof fetch = async (input) => {
		const url = new URL(input instanceof Request ? input.url : input);
		const cid = url.searchParams.get('cid') ?? '';

		if (url.origin === 'https://pds.test')
			return new Response(null, { status: 307, headers: { location: `https://storage.test/blocks/${cid}` } });

		const blob = t.net.blobs.get(url.pathname.split('/').at(-1) ?? '');

		return blob
			? new Response(new Uint8Array(blob.bytes), { headers: { 'content-type': 'image/png' } })
			: new Response(null, { status: 404 });
	};

	const response = await avatarOf(MARA, avatar, app(storing));

	expect(response.status).toBe(200);
	expect(new Uint8Array(await response.arrayBuffer())).toEqual(PNG);
});

it('says the image is unavailable when the PDS lacks it, fails, or answers with nothing', async () => {
	const failing = async () => new Response('Internal Server Error', { status: 500 });
	const empty = async () => new Response(null, { status: 200 });

	t.net.blobs.delete(avatar);

	await expect(avatarOf(MARA, avatar)).rejects.toMatchObject({ status: 404, body: { message: 'Image unavailable' } });
	await expect(avatarOf(MARA, avatar, app(failing))).rejects.toMatchObject({ status: 502 });
	await expect(avatarOf(MARA, avatar, app(empty))).rejects.toMatchObject({ status: 502 });
});

it("won't serve a blob as an avatar unless it's a type the lexicon takes", async () => {
	await expect(avatarOf(MARA, avatar, app(pds('image/svg+xml')))).rejects.toMatchObject({ status: 404 });
	await expect(avatarOf(MARA, avatar, app(pds(null)))).rejects.toMatchObject({ status: 404 });
});

/** The root's PDS, answering getBlob as the real one does: only for blobs one of the root's public records holds. */
const rootPds: typeof fetch = async (input, init) => {
	const cid = new URL(input instanceof Request ? input.url : input).searchParams.get('cid') ?? '';

	const isPublic = t.net.records
		.entries()
		.some(([key, record]) => key.startsWith(`${ROOT}|`) && JSON.stringify(record.value).includes(cid));

	return isPublic ? pds()(input, init) : Response.json({ error: 'BlobNotFound' }, { status: 400 });
};

/** What the route answers `viewer` for the root's blob `cid`. */
const rootAvatar = async (cid: string, viewer: string | null, appWith = app()) =>
	callRoute(GET, {
		app: appWith,
		viewer: viewer ? await t.viewer(viewer) : null,
		params: { did: ROOT, cid },
		fetch: rootPds
	});

/** A picture of its own, so its CID isn't Mara's. */
const PICTURE = new Uint8Array([...PNG, 2]);

/** The CID of the root's newest blob. */
const newestBlob = () => [...t.net.blobs.keys()].at(-1)!;

/** A party Ada starts with PICTURE as its avatar, still a draft. */
const draft = async (host = ADA) => {
	const picture = { upload: { bytes: PICTURE, mimeType: 'image/png' } };

	const space = await t.parties.start(await t.viewer(host), {
		basics: { name: 'Night Shift' },
		avatar: picture,
		publish: false
	});

	return { space, cid: newestBlob() };
};

/** The route's answer as bytes, with how it may be cached. */
const served = async (response: Response) => ({
	cache: response.headers.get('cache-control'),
	bytes: new Uint8Array(await response.arrayBuffer())
});

it("serves a draft party's avatar only to its people and staff, and a published one's to everyone", async () => {
	const host = await t.viewer(ADA);
	const { space, cid } = await draft();

	expect(await served(await rootAvatar(cid, ADA))).toEqual({ cache: 'private, no-store', bytes: PICTURE });
	expect((await rootAvatar(cid, STAFF)).status).toBe(200);
	await expect(rootAvatar(cid, LEE)).rejects.toMatchObject({ status: 404 });
	await expect(rootAvatar(cid, null)).rejects.toMatchObject({ status: 404 });

	const party = (await t.parties.bySpace(space))!;
	await t.parties.updatePage(host, space, {
		basics: { name: 'Night Shift' },
		avatar: 'keep',
		publish: true,
		swap: party.cid
	});

	expect(await served(await rootAvatar(cid, LEE))).toEqual({
		cache: 'public, max-age=31536000, immutable',
		bytes: PICTURE
	});
	// Once staff list it, its listing in the root's repo holds the picture, so the public read serves it without the
	// space.
	await t.sharedSpaces.setListed(await t.viewer(STAFF), space, true);
	const publicOnly = { ...app(), core: { ...t.core, fetchSpaceBlob: undefined } };

	expect(await served(await rootAvatar(cid, null, publicOnly))).toEqual({
		cache: 'public, max-age=31536000, immutable',
		bytes: PICTURE
	});
});

it('serves a picture several pages share to whoever can see any of them, whichever came first', async () => {
	// Ada's party and Lee's share a picture, as the same file uploads to the same CID.
	const { cid } = await draft();
	await draft(LEE);

	for (const viewer of [ADA, LEE])
		expect(await served(await rootAvatar(cid, viewer))).toEqual({ cache: 'private, no-store', bytes: PICTURE });
	await expect(rootAvatar(cid, null)).rejects.toMatchObject({ status: 404 });

	// A published party shows it too, which a PDS that only holds it in spaces still serves through the party's.
	await t.parties.start(await t.viewer('did:plc:host'), {
		basics: { name: 'Night Shift' },
		avatar: { upload: { bytes: PICTURE, mimeType: 'image/png' } },
		publish: true
	});
	const inSpacesOnly: typeof globalThis.fetch = async () => Response.json({ error: 'BlobNotFound' }, { status: 400 });

	const response = await callRoute(GET, { app: app(), params: { did: ROOT, cid }, fetch: inSpacesOnly });

	expect(await served(response)).toEqual({ cache: 'public, max-age=31536000, immutable', bytes: PICTURE });
});

it("is a 404 for a root blob no public record or page holds, and says so when its space can't be read", async () => {
	const stray = await t.net.client(ROOT).uploadBlob(new Uint8Array([...PNG, 3]), 'image/png');
	await expect(rootAvatar(stray.ref.$link, STAFF)).rejects.toMatchObject({ status: 404 });

	const { cid } = await draft();

	const failing = async () => {
		throw new Error('the space host is down');
	};

	await expect(rootAvatar(cid, ADA, { ...app(), core: { ...t.core, fetchSpaceBlob: failing } })).rejects.toMatchObject({
		status: 502,
		body: { message: 'Image unavailable' }
	});
});

it("is a 404 for a space's avatar when the app can't read spaces", async () => {
	const { cid } = await draft();

	await expect(
		rootAvatar(cid, ADA, { ...app(), core: { ...t.core, fetchSpaceBlob: undefined } })
	).rejects.toMatchObject({ status: 404, body: { message: 'Not found' } });
});
