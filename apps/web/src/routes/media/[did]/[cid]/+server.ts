import { error } from '@sveltejs/kit';
import { type AvatarPage, avatarPages } from '#lib/server/avatar-page.ts';
import { AVATAR_TYPES, imageResponse } from '#lib/server/images.ts';
import { spaceViewer } from '#lib/server/space-viewer.ts';
import type { RequestHandler } from './$types';

const CID = /^[a-z2-7]{20,100}$/;

const FOREVER = 'public, max-age=31536000, immutable';

/** The first of `pages`, public ones first, that the viewer can see. */
async function visiblePage(locals: App.Locals, pages: AvatarPage[]): Promise<AvatarPage | null> {
	for (const page of pages) if (page.isPublic || (await spaceViewer(locals, page.kind, page.space)).inside) return page;

	return null;
}

/**
 * The root's blob `cid` read through the space of a party whose page shows it as its avatar, for whoever can
 * see any such page: everyone once one is public, the people of any of them and staff before. The PDS serves a blob
 * only a space record holds through that space alone. Cached for good only while that page is public, since who may see
 * it can change.
 */
async function spaceAvatar(locals: App.Locals, cid: string): Promise<Response> {
	const { app, log } = locals;
	const page = await visiblePage(locals, await avatarPages(app.db, cid));

	if (!page) error(404, 'Not found');

	const blob = await app.core.fetchSpaceBlob?.(page.space, app.rootDid, cid).catch((cause: unknown) => {
		log.warn("couldn't fetch an avatar from its space", { err: cause, space: page.space });
		error(502, 'Image unavailable');
	});

	if (!blob) error(404, 'Not found');

	return imageResponse(new Uint8Array(blob.bytes), blob.mimeType, AVATAR_TYPES, {
		cacheControl: page.isPublic ? FOREVER : 'private, no-store',
		log
	});
}

/**
 * Serves avatars through our origin (CIDs are immutable, so public ones cache forever): project and party pictures
 * from the root account's PDS, public ones from its repo and a party's other ones through its space (spaceAvatar),
 * and a person's profile avatar from theirs, only for the CID their indexed profile names as its avatar. Their PDS
 * comes from their DID document, which anyone can publish, so that request goes through the identity resolver's
 * guarded fetch: no redirects, and no private or loopback address, checked as it connects.
 */
export const GET: RequestHandler = async ({ params, locals, fetch }) => {
	const { app } = locals;
	const { did, cid } = params;
	const isRoot = did === app.rootDid;

	if (!CID.test(cid)) error(404, 'Not found');

	if (!isRoot) {
		const profile = await app.profiles.get(did).catch(() => null);

		if (profile?.record.basics.avatar?.ref.$link !== cid) error(404, 'Not found');
	}

	const { pds } = await app.identity.resolve(did);
	// Blobs come from the PDS until HappyView serves them.
	// ast-grep-ignore: no-direct-pds-read
	const url = new URL('/xrpc/com.atproto.sync.getBlob', pds);
	url.searchParams.set('did', did);
	url.searchParams.set('cid', cid);
	const signal = AbortSignal.timeout(15_000);

	// The root's PDS is our own.
	// ast-grep-ignore: no-unguarded-fetch
	const request = isRoot ? fetch(url, { signal }) : app.identity.fetch(url, { redirect: 'error', signal });

	const upstream = await request.catch((cause: unknown) => {
		locals.log.warn("couldn't fetch an avatar from an account's PDS", { err: cause, did });
		error(404, 'Not found');
	});

	// A blob no public record of the root's holds yet: a draft party's avatar.
	if (isRoot && !upstream.ok) return spaceAvatar(locals, cid);

	if (!upstream.ok || !upstream.body) error(upstream.status === 404 ? 404 : 502, 'Image unavailable');
	const type = upstream.headers.get('content-type') ?? 'application/octet-stream';

	return imageResponse(upstream.body, type, AVATAR_TYPES, {
		cacheControl: FOREVER,
		log: locals.log
	});
};
