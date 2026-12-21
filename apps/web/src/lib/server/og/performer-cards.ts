import { error, redirect } from '@sveltejs/kit';
import MixCard, { type MixCardProps, mixLine } from '#lib/og/cards/MixCard.svelte';
import { isDrawable } from '#lib/og/drawable.ts';
import type { MixReport } from '#lib/mix/report.ts';
import type { Mix } from '#lib/types.ts';
import PerformerCard from '#lib/og/cards/PerformerCard.svelte';
import { type Core, UserError } from '../core';
import type { Logger } from '../logger';
import { PHOTO_TYPES } from '../images';
import { performerUri } from '../performer-uri';
import { hideInactiveAccount } from '../profile-page';
import { djShown, nthMix, type ShownPerformer } from '../shown-performer';
import { cardImage, dataUrlBytes, inTime, nextGig, performerAvatar, performerCard } from './cards';
import { clipResponse } from './clips';
import { drawMixClip } from './mix-clip';
import { renderWithLoop } from './loops';
import { cardPaths, clipPaths } from './paths';
import { renderCard } from './render';
import { cards, type Drawing, HOUR, HOURLY, sendToSiteCard } from './serve';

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

			return renderWithLoop({ app, flags }, { card: path, did: shown.ref.did, drawing }, PerformerCard, {
				...performerCard(shown, avatar),
				nextGig: nextGig(shows ?? []),
				waveform: report?.waveform
			});
		},
		{ cacheControl: HOURLY, ttl: HOUR * 1000 }
	);
}

/**
 * What the card of a performer's mix shows but its line, from its published `report`: its own cover, or the performer's
 * picture without one, in the mix's card colors.
 */
async function mixCardProps(
	core: Core,
	shown: ShownPerformer,
	mix: Mix,
	report: MixReport,
	drawing: Drawing,
	log: Logger
): Promise<Omit<MixCardProps, 'line'>> {
	// A report's cover takes the same types as a press photo (mix/schema.ts).
	const cover = report.mix.cover && dataUrlBytes(report.mix.cover);
	const embedded = cover && (await cardImage(cover, { width: COVER, height: COVER, accept: PHOTO_TYPES }, log));

	return {
		title: mix.title,
		performer: shown.name,
		cover: embedded || (await performerAvatar(core, shown, COVER, drawing, log)),
		tracks: report.plays.length,
		waveform: report.waveform,
		colors: mix.cardColors
	};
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
			const card = await mixCardProps(app.core, shown, mix, report, drawing, log);

			return renderCard(MixCard, { ...card, line: mixLine(report.mix.durationSecs, report.plays.length) });
		});
	} catch (cause) {
		if (cause instanceof UserError) error(cause.status, cause.message);
		throw cause;
	}
}

/**
 * Makes the clip of a performer's `n`th mix in the background (clips.ts), from its published `report`, unless
 * pauseOgClips is on or the mix has no card (a name its fonts can't draw), since the card is the clip's poster. A clip
 * drawn without a picture that didn't load is given up, to be tried again by the next view, since its address keeps it
 * for good. Gives its address once it's made, and undefined until then.
 */
export async function storedMixClip(
	{ app, flags }: Pick<App.Locals, 'app' | 'flags'>,
	shown: ShownPerformer,
	{ mix, n }: { mix: Mix; n: number },
	report: MixReport
): Promise<string | undefined> {
	if (!isDrawable(shown.name)) return undefined;
	const path = clipPaths.mix(shown.ref, n, shown.cid);

	if (await app.clips.stored(path)) return path;

	if (flags.pauseOgClips) return undefined;

	void app.clips.warm(path, async (log) => {
		const drawing: Drawing = { partial: false };
		const card = await mixCardProps(app.core, shown, mix, report, drawing, log);

		if (drawing.partial) throw new Error("the performer's picture didn't load");

		return drawMixClip(card, report);
	});

	return undefined;
}

/** The clip of a performer's `n`th mix with a tracklist, at the version `version` names (clipPaths), when it's made. */
export async function mixClipResponse(
	{ app }: App.Locals,
	shown: ShownPerformer | null,
	params: { n: string; version: string },
	range: string | null
): Promise<Response> {
	const found = shown && nthMix(shown.performer.mixes, params.n);

	if (!shown || !found?.mix.tracklist) error(404, 'Not found');
	await hideInactivePerformer(app, shown);
	const path = clipPaths.mix(shown.ref, found.n, shown.cid);

	if (!path.endsWith(`/${params.version}.mp4`)) redirect(302, path);

	return clipResponse(await app.clips.file(path), range, params.version);
}
