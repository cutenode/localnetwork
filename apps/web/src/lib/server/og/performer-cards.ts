import { error, redirect } from '@sveltejs/kit';
import MixCard from '#lib/og/cards/MixCard.svelte';
import PerformerCard from '#lib/og/cards/PerformerCard.svelte';
import { UserError } from '../core';
import { PHOTO_TYPES } from '../images';
import { nthMix } from '../mix-page';
import { performerUri } from '../performer-uri';
import { hideInactiveAccount } from '../profile-page';
import { djShown, type ShownPerformer } from '../shown-performer';
import { cardImage, dataUrlBytes, inTime, nextGig, performerAvatar, performerCard } from './cards';
import { cardPaths } from './paths';
import { renderCard } from './render';
import { cards, HOUR, HOURLY, sendToSiteCard } from './serve';

/**
 * A performer's link preview cards: a DJ's (a profile with the performer section), as their pages show to anyone
 * signed out, since crawlers ask signed out. Who asks doesn't change what's drawn: a card is kept and served to
 * everyone. While pauseOgCards is on, only a card already drawn is served, and the rest send on to the site's.
 */

const COVER = 300;

/** The DJ `did` as their cards show them, or null when their profile has no performer section. */
export async function djForCard(locals: App.Locals, did: string): Promise<ShownPerformer | null> {
	const profile = await locals.app.profiles.get(did);

	return profile?.record.performer ? djShown(profile) : null;
}

/** Hides a performer's cards once their account isn't active, as their pages are. */
export const hideInactivePerformer = (app: App.Locals['app'], { ref }: ShownPerformer): Promise<void> =>
	hideInactiveAccount(app, ref.did);

/**
 * A performer's card at version `cid`, sending an old one on to the current card. Their next gig can change without
 * their profile changing, so the card is drawn again hourly. The waveform is their latest mix's: the first with a
 * tracklist, as their page lists them.
 */
export async function performerCardResponse(
	{ app, log, flags }: App.Locals,
	shown: ShownPerformer | null,
	cid: string
): Promise<Response> {
	if (!shown) error(404, 'Not found');
	await hideInactivePerformer(app, shown);
	const path = cardPaths.performer(shown.ref, shown.cid);

	if (cid !== shown.cid) redirect(302, path);

	if (flags.pauseOgCards) return cards.kept(path, HOURLY) ?? sendToSiteCard(log, path);
	const tracklist = shown.performer.mixes?.find((mix) => mix.tracklist)?.tracklist;

	return cards.respond(
		log,
		path,
		async (drawing) => {
			const [avatar, shows, report] = await Promise.all([
				performerAvatar(app.core, shown, 360, drawing, log),
				inTime(() => app.shows.forPerformer(performerUri(app.core.rootDid, shown.ref)), drawing, log),
				tracklist && inTime(() => app.tracklists.published(tracklist, shown.repo), drawing, log)
			]);

			return renderCard(PerformerCard, {
				...performerCard(shown, avatar),
				nextGig: nextGig(shows ?? []),
				waveform: report?.waveform
			});
		},
		{ cacheControl: HOURLY, ttl: HOUR * 1000 }
	);
}

/** The card of a performer's `n`th mix with a tracklist, at their record's version `cid`. */
export async function mixCardResponse(
	{ app, log, flags }: App.Locals,
	shown: ShownPerformer | null,
	params: { n: string; cid: string }
): Promise<Response> {
	const found = shown && nthMix(shown.performer.mixes, params.n);
	const tracklist = found?.mix.tracklist;

	if (!shown || !found || !tracklist) error(404, 'Not found');
	await hideInactivePerformer(app, shown);
	const { mix, n } = found;
	const path = cardPaths.mix(shown.ref, n, shown.cid);

	if (params.cid !== shown.cid) redirect(302, path);

	if (flags.pauseOgCards) return cards.kept(path) ?? sendToSiteCard(log, path);

	try {
		return await cards.respond(log, path, async (drawing) => {
			const report = await app.tracklists.published(tracklist, shown.repo);
			// A report's cover takes the same types as a press photo (mix/schema.ts).
			const cover = report.mix.cover && dataUrlBytes(report.mix.cover);
			const embedded = cover && (await cardImage(cover, { width: COVER, height: COVER, accept: PHOTO_TYPES }, log));

			return renderCard(MixCard, {
				title: mix.title,
				performer: shown.name,
				durationSecs: report.mix.durationSecs,
				tracks: report.plays.length,
				// Without a cover of its own, the performer's picture.
				cover: embedded || (await performerAvatar(app.core, shown, COVER, drawing, log)),
				waveform: report.waveform
			});
		});
	} catch (cause) {
		if (cause instanceof UserError) error(cause.status, cause.message);
		throw cause;
	}
}
