import { error } from '@sveltejs/kit';
import { findEvent, LINK_TOKEN } from '#lib/server/event-page.ts';
import { EVENT_MEDIA_TYPES, imageResponse } from '#lib/server/images.ts';
import { findParty } from '#lib/server/party-page.ts';
import type { RequestHandler } from './$types';

/**
 * One of an event's pictures, for whoever can open the event (findEvent): a private one's only with its link's token.
 * The root holds it, read through the party's space, since a draft's or a private event's is in no public record.
 * Cached for good only while the event is listed, since who may see it can change.
 */
export const GET: RequestHandler = async ({ locals, params, url }) => {
	const { app, log } = locals;
	const found = await findParty(locals, params.key);
	const shown = await findEvent(locals, found, params.rkey, url.searchParams.get(LINK_TOKEN));
	const picture = shown?.record.media?.find(({ content }) => content.ref.$link === params.cid);

	if (!shown || !picture) error(404, 'Not found');

	const blob = await app.core.fetchSpaceBlob?.(shown.space, app.rootDid, params.cid).catch((cause: unknown) => {
		log.warn("couldn't fetch an event's picture from its party's space", { err: cause, event: shown.uri });
		error(502, 'Image unavailable');
	});

	if (!blob) error(404, 'Not found');

	return imageResponse(new Uint8Array(blob.bytes), blob.mimeType, EVENT_MEDIA_TYPES, {
		cacheControl: shown.standing.listed ? 'public, max-age=31536000, immutable' : 'private, no-store',
		log
	});
};
