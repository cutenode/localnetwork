import { clipResponse } from '#lib/server/og/clips.ts';
import type { RequestHandler } from './$types';

/** A list page's loop (list-loop.ts), once it's made, at the version a hash of what its card shows names. */
export const GET: RequestHandler = async ({ params, locals, request, url }) =>
	clipResponse(await locals.app.clips.file(url.pathname), request.headers.get('range'), params.version);
