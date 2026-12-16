import { error } from '@sveltejs/kit';
import ListCard from '#lib/og/cards/ListCard.svelte';
import { unlessOffline } from '#lib/server/happyview/offline.ts';
import { isListPage, LIST_CARDS } from '#lib/server/og/list-cards.ts';
import { cardPaths } from '#lib/server/og/paths.ts';
import { renderCard } from '#lib/server/og/render.ts';
import { cards, directoryOffline, HOUR, HOURLY, sendToSiteCard } from '#lib/server/og/serve.ts';
import type { RequestHandler } from './$types';

/**
 * A list page's link-preview card (the charts, Find DJs, Shows, Artists), drawn from what the page lists and kept for an
 * hour, since that changes apart from any one record. A kept card is served without asking the directory; while the
 * directory is offline, a crawler is asked to come back, and while drawing is paused it's sent to the site's card.
 */
export const GET: RequestHandler = async ({ params, locals }) => {
	const { app, log, flags } = locals;
	const { page } = params;

	if (!isListPage(page)) error(404, 'Not found');
	const path = cardPaths.list(page);
	const kept = cards.kept(path, HOURLY);

	if (kept) return kept;

	if (flags.pauseOgCards) return sendToSiteCard(log, path);
	const props = await unlessOffline(log, () => LIST_CARDS[page].props(app, flags));

	if (!props) return directoryOffline();

	return cards.respond(log, path, () => renderCard(ListCard, props), { cacheControl: HOURLY, ttl: HOUR * 1000 });
};
