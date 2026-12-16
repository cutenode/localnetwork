import { error, redirect } from '@sveltejs/kit';
import { defaultCover, groundOf } from '#lib/cover/render.ts';
import { COLLECTION } from '#lib/nsid.ts';
import EventCard from '#lib/og/cards/EventCard.svelte';
import { CARD } from '#lib/og/style.ts';
import { spaceRecordUri } from '#lib/server/atproto/spaces.ts';
import { eventView } from '#lib/server/event-page.ts';
import { requireFlag } from '#lib/server/http.ts';
import { coverImage } from '#lib/server/og/cards.ts';
import { eventCard, lineupPictures } from '#lib/server/og/event-card.ts';
import { cardPaths } from '#lib/server/og/paths.ts';
import { renderCard } from '#lib/server/og/render.ts';
import { cards, DAILY, DAY, sendToSiteCard } from '#lib/server/og/serve.ts';
import type { RequestHandler } from './$types';

/**
 * An event's link-preview card, behind `spacePages` like its page: its cover, night, party, place and lineup with their
 * pictures, at the version a hash of what it shows but the pictures names (event-card.ts). Only a published public
 * event of a published party has one: a private one opens only with its link. The lineup's pictures change apart from
 * it, so it's drawn again daily. An old version is sent on to the current card.
 */
export const GET: RequestHandler = async ({ params, locals }) => {
	requireFlag(locals, 'spacePages');
	const { app, log } = locals;
	const party = await app.parties.bySkey(params.key);

	if (!party?.publishedAt) error(404, 'Not found');
	const shown = await app.events.get(spaceRecordUri(party.space, app.core.rootDid, COLLECTION.event, params.rkey));

	if (!shown?.record.publishedAt || shown.record.audience !== 'public') error(404, 'Not found');
	const view = await eventView(app, shown);
	const card = eventCard(party.basics.name, view);

	if (!card) error(404, 'Not found');
	const path = cardPaths.event(party.skey, shown.rkey, card.version);

	if (params.version !== card.version) redirect(302, path);

	if (locals.flags.pauseOgCards) return cards.kept(path, DAILY) ?? sendToSiteCard(log, path);

	return cards.respond(
		log,
		path,
		async (drawing) => {
			const [cover, pictures] = await Promise.all([
				coverImage(shown.rkey, CARD.width, CARD.height),
				lineupPictures(app, { credits: shown.record.lineup ?? [], lineup: view.lineup }, drawing, log)
			]);

			return renderCard(EventCard, {
				...card.props,
				cover: { src: cover, ground: groundOf(defaultCover(shown.rkey)) },
				lineup: card.props.lineup.map((name, i) => ({ name, avatar: pictures[i] ?? null }))
			});
		},
		{ cacheControl: DAILY, ttl: DAY * 1000 }
	);
};
