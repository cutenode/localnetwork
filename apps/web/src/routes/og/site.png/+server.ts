import SiteCard from '#lib/og/cards/SiteCard.svelte';
import { inTime } from '#lib/server/og/cards.ts';
import { renderWithLoop } from '#lib/server/og/loops.ts';
import { cardPaths } from '#lib/server/og/paths.ts';
import { cards, DAILY, DAY } from '#lib/server/og/serve.ts';
import type { RequestHandler } from './$types';

/**
 * The link-preview card of the site's own pages, with how many DJs are listed. That moves slowly, so it's kept for a
 * day; without the directory it's drawn without them, and kept 10 minutes (inTime).
 */
export const GET: RequestHandler = ({ locals }) => {
	const { app, log } = locals;

	return cards.respond(
		log,
		cardPaths.site,
		async (drawing) => {
			const stats = await inTime(() => app.performers.stats(), drawing, log);

			return renderWithLoop(locals, { card: cardPaths.site, drawing }, SiteCard, {
				listed: stats && { djs: stats.total, cities: stats.cityCount }
			});
		},
		{ cacheControl: DAILY, ttl: DAY * 1000 }
	);
};
