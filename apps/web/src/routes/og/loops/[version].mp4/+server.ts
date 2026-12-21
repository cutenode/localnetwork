import { clipResponse } from '#lib/server/og/clips.ts';
import type { RequestHandler } from './$types';

/** The loop of a card that's no DJ's own (loops.ts), once it's made, at the version a hash of what the card shows names. */
export const GET: RequestHandler = async ({ params, locals, request, url }) =>
	clipResponse(await locals.app.clips.file(url.pathname), request.headers.get('range'), params.version);
