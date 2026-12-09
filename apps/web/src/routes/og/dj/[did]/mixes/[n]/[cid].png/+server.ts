import { djForCard, mixCardResponse } from '#lib/server/og/performer-cards.ts';
import type { RequestHandler } from './$types';

/** A DJ's mix's link-preview card, for the nth mix on their profile, when it has a tracklist. */
export const GET: RequestHandler = async ({ params, locals }) =>
	mixCardResponse(locals, await djForCard(locals, params.did), params);
