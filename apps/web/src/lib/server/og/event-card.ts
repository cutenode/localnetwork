import { defaultCover, groundOf } from '#lib/cover/render.ts';
import type { EventPageView } from '#lib/events.ts';
import { asShowDate, nightLabel } from '#lib/format.ts';
import { type EventCardProps, FACE_SIZE, FACES } from '#lib/og/cards/EventCard.svelte';
import { cardLook } from '#lib/og/pixels.ts';
import { CARD } from '#lib/og/style.ts';
import { isCancelled } from '#lib/shows.ts';
import type { EventCredit } from '#lib/types.ts';
import type { Logger } from '../logger';
import { parsePerformerUri } from '../performer-uri';
import type { EventView } from '../services/events';
import { coverImage, performerAvatar } from './cards';
import { versionOf } from './paths';
import type { Drawing } from './serve';

type Services = App.Locals['app'];

/**
 * What an event's card shows but its cover and its lineup's pictures, and the version that names the card: a hash of
 * all of it, since it draws from its party's, venue's and lineup's records too. Someone on the lineup who has left the
 * site is left off it. Null for an event with no night yet (a draft), which has no card. Its card colors are what its
 * cover is drawn in.
 */
export function eventCard(
	party: string,
	event: Pick<EventPageView, 'name' | 'startsAt' | 'status' | 'venue' | 'lineup' | 'cardColors'>
) {
	if (!event.startsAt) return null;

	const props = {
		name: event.name,
		party,
		night: nightLabel(asShowDate(event.startsAt)),
		place: event.venue && [event.venue.name, event.venue.locality].filter(Boolean).join(', '),
		cancelled: isCancelled(event),
		lineup: event.lineup.filter((entry) => entry.value).map((entry) => entry.name),
		colors: event.cardColors
	};

	return { props, version: versionOf({ props }) };
}

/**
 * The picture of one on an event's lineup: a DJ's profile picture while their account is active, or an act's, or null
 * for their monogram (as performerAvatar, which waits only so long for it).
 */
async function lineupPicture(
	app: Services,
	credit: EventCredit,
	drawing: Drawing,
	log: Logger
): Promise<string | null> {
	const { core } = app;
	const named = parsePerformerUri(core.rootDid, credit.performer);
	const ref = named && (await app.unclaimedDjs.credited(named));

	if (ref?.kind === 'dj') {
		const [profile, status] = await Promise.all([app.profiles.get(ref.did), core.accountStatuses.status(ref.did)]);

		return profile && status === 'active'
			? performerAvatar(core, { repo: ref.did, basics: profile.record.basics }, FACE_SIZE, drawing, log)
			: null;
	}

	const act = ref?.kind === 'act' ? await app.performerRegistry.byKey(ref.skey) : null;

	return act?.kind === 'act'
		? performerAvatar(core, { repo: core.rootDid, basics: act.act.basics }, FACE_SIZE, drawing, log)
		: null;
}

/**
 * Everything an event's card draws: what eventCard gives (`card`), its cover, and the pictures of the first few on its
 * lineup, in its order. `lineup` is what its page made of each of the event's credits, which says who has left.
 */
export async function eventCardProps(
	app: Services,
	{ rkey, record }: Pick<EventView, 'rkey' | 'record'>,
	{ card, lineup }: { card: NonNullable<ReturnType<typeof eventCard>>['props']; lineup: EventPageView['lineup'] },
	drawing: Drawing,
	log: Logger
): Promise<EventCardProps> {
	const named = (record.lineup ?? []).filter((_, i) => lineup[i]?.value);
	const { colors, ...shown } = card;

	const [cover, pictures] = await Promise.all([
		coverImage(rkey, CARD.width, CARD.height, colors),
		Promise.all(named.slice(0, FACES).map((credit) => lineupPicture(app, credit, drawing, log)))
	]);

	return {
		...shown,
		cover: { src: cover, ground: cardLook(colors)?.ground ?? groundOf(defaultCover(rkey)) },
		lineup: shown.lineup.map((name, i) => ({ name, avatar: pictures[i] ?? null }))
	};
}
