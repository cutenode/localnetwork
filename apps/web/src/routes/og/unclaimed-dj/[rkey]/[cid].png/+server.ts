import { error, redirect } from '@sveltejs/kit';
import PerformerCard from '#lib/og/cards/PerformerCard.svelte';
import { requireFlag } from '#lib/server/http.ts';
import { unclaimedDjCard } from '#lib/server/og/cards.ts';
import { cardPaths } from '#lib/server/og/paths.ts';
import { renderWithLoop } from '#lib/server/og/loops.ts';
import { cards, sendToSiteCard } from '#lib/server/og/serve.ts';
import type { RequestHandler } from './$types';

/**
 * The link-preview card of a DJ a lineup names before they have a profile, behind `spacePages` like their page. Once
 * they claim it, their page is their profile's, with its own card.
 */
export const GET: RequestHandler = async ({ params, locals }) => {
	requireFlag(locals, 'spacePages');
	const { app, log } = locals;
	const dj = await app.unclaimedDjs.byRkey(params.rkey);

	if (!dj || dj.claimedBy) error(404, 'Not found');
	const path = cardPaths.unclaimedDj(dj);

	if (params.cid !== dj.cid) redirect(302, path);

	if (locals.flags.pauseOgCards) return cards.kept(path) ?? sendToSiteCard(log, path);

	return cards.respond(log, path, (drawing) =>
		renderWithLoop(locals, { card: path, drawing }, PerformerCard, unclaimedDjCard(dj))
	);
};
