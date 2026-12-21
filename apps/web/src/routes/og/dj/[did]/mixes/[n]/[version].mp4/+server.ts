import { djForCard, mixClipResponse } from '#lib/server/og/performer-cards.ts';
import type { RequestHandler } from './$types';

/** A DJ's mix's link-preview clip, for the nth mix on their profile, once it's made (clips.ts). */
export const GET: RequestHandler = async ({ params, locals, request }) =>
	mixClipResponse(locals, await djForCard(locals, params.did), params, request.headers.get('range'));
