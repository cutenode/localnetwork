import { djTeam, kitPhotoResponse } from '#lib/server/press-kit-pages.ts';
import type { RequestHandler } from './$types';

/** A photo of one of a DJ's press kits (see kitPhoto). */
export const GET: RequestHandler = async (event) =>
	kitPhotoResponse(event, (await djTeam(event)).team, event.params.rkey, event.params.cid);
