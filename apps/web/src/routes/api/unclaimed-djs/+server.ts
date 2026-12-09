import { json } from '@sveltejs/kit';
import { z } from 'zod';
import { UserError } from '#lib/server/core.ts';
import { clientIp, requireFlag } from '#lib/server/http.ts';
import { unclaimedDjOptions } from '#lib/server/services/unclaimed-djs.ts';
import { type AddUnclaimedDjResponse, MAX_DJ_LINKS, type UnclaimedDjsResponse } from '#lib/unclaimed-djs.ts';
import type { RequestHandler } from './$types';

/** A DJ to add to a party's lineups: the party's space, their name, and the links the host has for them. */
const addBody = z.object({
	party: z.string().max(500),
	name: z.string().max(640),
	links: z.array(z.string().max(2048)).max(MAX_DJ_LINKS * 2)
});

/**
 * Unclaimed DJs for the lineup picker, by name (`q`) and by any `link` the host typed, so a later lineup finds the DJ
 * an earlier one added, or the profile of the DJ who claimed it. Lineups are on event pages, behind spacePages, so the picker is too.
 */
export const GET: RequestHandler = async (event) => {
	const { app } = event.locals;

	requireFlag(event.locals, 'spacePages');

	if (!app.limits.search.take(`unclaimed-djs:${clientIp(event)}`))
		return json({ djs: [] } satisfies UnclaimedDjsResponse, { status: 429 });
	const { searchParams } = event.url;
	const links = searchParams.getAll('link').slice(0, MAX_DJ_LINKS);
	const djs = await app.unclaimedDjs.search(searchParams.get('q') ?? '', links);

	return json({ djs: await unclaimedDjOptions(app.accounts, djs) } satisfies UnclaimedDjsResponse, {
		headers: { 'cache-control': 'private, max-age=60' }
	});
};

/** Adds a DJ not on Local Network to a party's lineups, or answers with the one a link shows is already there. */
export const POST: RequestHandler = async (event) => {
	const { app, viewer, log } = event.locals;

	requireFlag(event.locals, 'spacePages');

	if (!viewer) return json({ error: 'Sign in to add a DJ' } satisfies AddUnclaimedDjResponse, { status: 401 });
	const body = addBody.safeParse(await event.request.json().catch(() => null));

	if (!body.success)
		return json({ error: "Enter the DJ's name and links" } satisfies AddUnclaimedDjResponse, { status: 400 });

	try {
		const { dj, reused } = await app.unclaimedDjs.add(viewer, body.data.party, body.data);
		const [option] = await unclaimedDjOptions(app.accounts, [dj]);

		return json({ dj: option, reused } satisfies AddUnclaimedDjResponse);
	} catch (error) {
		if (!(error instanceof UserError)) throw error;
		log.info('refused to add an unclaimed DJ', { reason: error.message });

		return json({ error: error.message } satisfies AddUnclaimedDjResponse, { status: error.status });
	}
};
