import type { EventPageView } from '#lib/events.ts';
import { asShowDate, nightLabel } from '#lib/format.ts';
import { FACE_SIZE, FACES } from '#lib/og/cards/EventCard.svelte';
import { isCancelled } from '#lib/shows.ts';
import type { EventCredit } from '#lib/types.ts';
import type { Logger } from '../logger';
import { parsePerformerUri } from '../performer-uri';
import { performerAvatar } from './cards';
import { versionOf } from './paths';
import type { Drawing } from './serve';

type Services = App.Locals['app'];

/**
 * What an event's card shows but its cover and its lineup's pictures, and the version that names the card: a hash of
 * all of it, since it draws from its party's, venue's and lineup's records too. Someone on the lineup who has left the
 * site is left off it. Null for an event with no night yet (a draft), which has no card.
 */
export function eventCard(
	party: string,
	event: Pick<EventPageView, 'name' | 'startsAt' | 'status' | 'venue' | 'lineup'>
) {
	if (!event.startsAt) return null;

	const props = {
		name: event.name,
		party,
		night: nightLabel(asShowDate(event.startsAt)),
		place: event.venue && [event.venue.name, event.venue.locality].filter(Boolean).join(', '),
		cancelled: isCancelled(event),
		lineup: event.lineup.filter((entry) => entry.value).map((entry) => entry.name)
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
 * The pictures of the first few on the lineup the card names, in its order: `credits` are the event's, and `lineup`
 * what its page made of each, which says who has left.
 */
export function lineupPictures(
	app: Services,
	{ credits, lineup }: { credits: EventCredit[]; lineup: EventPageView['lineup'] },
	drawing: Drawing,
	log: Logger
): Promise<(string | null)[]> {
	const named = credits.filter((_, i) => lineup[i]?.value);

	return Promise.all(named.slice(0, FACES).map((credit) => lineupPicture(app, credit, drawing, log)));
}
