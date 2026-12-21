import { error, redirect } from '@sveltejs/kit';
import PressKitCard from '#lib/og/cards/PressKitCard.svelte';
import { CARD } from '#lib/og/style.ts';
import { PHOTO_TYPES } from '#lib/server/images.ts';
import { cardImage, performerAvatar, performerCard, inTime } from '#lib/server/og/cards.ts';
import { cardPaths } from '#lib/server/og/paths.ts';
import { hideInactivePerformer } from '#lib/server/og/performer-cards.ts';
import { renderWithLoop } from '#lib/server/og/loops.ts';
import { cards, sendToSiteCard } from '#lib/server/og/serve.ts';
import { shownByRef } from '#lib/server/shown-performer.ts';
import type { RequestHandler } from './$types';

/**
 * A press kit's link-preview card: its first public photo (never one from the private part), or the DJ's card
 * without one, in the kit's own card colors. Its CID is the press kit's, which changes on every publish. Only a press kit whose DJ has a profile to
 * draw has one.
 */
export const GET: RequestHandler = async ({ params, locals }) => {
	const { app, log } = locals;
	const kit = await app.epks.byKey(params.rkey);

	if (!kit) error(404, 'Not found');

	const shown = await shownByRef(app, kit.owner.ref);

	if (!shown) error(404, 'Not found');
	await hideInactivePerformer(app, shown);
	const path = cardPaths.pressKit(kit.epk);

	if (params.cid !== kit.epk.cid) redirect(302, path);

	if (locals.flags.pauseOgCards) return cards.kept(path) ?? sendToSiteCard(log, path);

	return cards.respond(log, path, async (drawing) => {
		const first = kit.epk.record.photos?.[0];

		const photo = first && (await inTime(() => app.epks.photo(kit.epk, first.image.ref.$link, false), drawing, log));

		const drawn = photo && (await cardImage(photo.bytes, { ...CARD, accept: PHOTO_TYPES }, log));

		return renderWithLoop(locals, { card: path, did: shown.ref.did, drawing }, PressKitCard, {
			performer: {
				...performerCard(shown, drawn ? null : await performerAvatar(app.core, shown, 360, drawing, log)),
				colors: kit.epk.record.cardColors
			},
			headline: kit.epk.record.headline ?? null,
			photo: drawn || null
		});
	});
};
