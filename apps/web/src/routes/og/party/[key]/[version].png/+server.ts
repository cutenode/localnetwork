import { error, redirect } from '@sveltejs/kit';
import SpaceCard, { pictureSize } from '#lib/og/cards/SpaceCard.svelte';
import { requireFlag } from '#lib/server/http.ts';
import { performerAvatar } from '#lib/server/og/cards.ts';
import { renderWithLoop } from '#lib/server/og/loops.ts';
import { cardPaths } from '#lib/server/og/paths.ts';
import { cards, sendToSiteCard } from '#lib/server/og/serve.ts';
import { partyCard } from '#lib/server/og/space-cards.ts';
import { upcomingEvents } from '#lib/server/party-page.ts';
import type { RequestHandler } from './$types';

/**
 * A party's link-preview card, behind `spacePages` like its page: its picture, its place and its next nights that
 * anyone may see, at the version a hash of them names (space-cards.ts). A draft has none. An old version is sent on to
 * the current card.
 */
export const GET: RequestHandler = async ({ params, locals }) => {
	requireFlag(locals, 'spacePages');
	const { app, log } = locals;
	const party = await app.parties.bySkey(params.key);

	if (!party?.publishedAt) error(404, 'Not found');
	const { props, version } = partyCard(party, await upcomingEvents(app, party, false));
	const path = cardPaths.party(party.skey, version);

	if (params.version !== version) redirect(302, path);

	if (locals.flags.pauseOgCards) return cards.kept(path) ?? sendToSiteCard(log, path);
	const size = pictureSize(props.nights.length);

	return cards.respond(log, path, async (drawing) =>
		renderWithLoop(locals, { card: path, drawing }, SpaceCard, {
			...props,
			// A party's picture is a blob in the root's repo, which writes its page.
			picture: await performerAvatar(app.core, { repo: app.core.rootDid, basics: party.basics }, size, drawing, log)
		})
	);
};
