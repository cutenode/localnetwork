import { djForCard, performerCardResponse } from '#lib/server/og/performer-cards.ts';
import type { RequestHandler } from './$types';

/** A DJ's link-preview card: only a profile with the performer section has one. */
export const GET: RequestHandler = async ({ params, locals }) =>
	performerCardResponse(locals, await djForCard(locals, params.did), params.cid);
