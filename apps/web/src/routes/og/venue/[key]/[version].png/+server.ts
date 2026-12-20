import { error, redirect } from '@sveltejs/kit';
import SpaceCard, { pictureSize } from '#lib/og/cards/SpaceCard.svelte';
import { venueEvents } from '#lib/server/events-list.ts';
import { requireFlag } from '#lib/server/http.ts';
import { coverImage } from '#lib/server/og/cards.ts';
import { renderWithLoop } from '#lib/server/og/loops.ts';
import { cardPaths } from '#lib/server/og/paths.ts';
import { cards, sendToSiteCard } from '#lib/server/og/serve.ts';
import { venueCard } from '#lib/server/og/space-cards.ts';
import type { RequestHandler } from './$types';

/**
 * A venue's link-preview card, behind `spacePages` like its page: its cover, which stands in for a photo there too, its
 * address and its next nights, at the version a hash of them names (space-cards.ts). An old version is sent on to the
 * current card.
 */
export const GET: RequestHandler = async ({ params, locals }) => {
	requireFlag(locals, 'spacePages');
	const { app, log } = locals;
	const venue = await app.venues.bySkey(params.key);

	if (!venue) error(404, 'Not found');
	const { props, version } = venueCard(venue, await venueEvents(app, venue.space));
	const path = cardPaths.venue(venue.skey, version);

	if (params.version !== version) redirect(302, path);

	if (locals.flags.pauseOgCards) return cards.kept(path) ?? sendToSiteCard(log, path);
	const size = pictureSize(props.nights.length);

	return cards.respond(log, path, async (drawing) =>
		renderWithLoop(locals, { card: path, drawing }, SpaceCard, {
			...props,
			picture: await coverImage(venue.skey, size, size, props.colors)
		})
	);
};
