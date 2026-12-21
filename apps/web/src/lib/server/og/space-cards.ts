import type { EventSummary, ListedEvent } from '#lib/events.ts';
import { asShowDate, nightLabel, placeLabel } from '#lib/format.ts';
import type { SpaceCardProps } from '#lib/og/cards/SpaceCard.svelte';
import { isCancelled } from '#lib/shows.ts';
import { addressLabel } from '#lib/venues.ts';
import type { PartyView } from '../services/parties';
import type { VenueView } from '../services/venues';
import { versionOf } from './paths';

/** How many nights a venue's or a party's card lists. */
const NIGHTS = 3;

type Night = { name: string; startsAt?: string; status?: string; with: string | null };

/** The first nights of `events` (soonest first) that aren't cancelled, as a venue's or a party's card lists them. */
const nights = (events: Night[]): SpaceCardProps['nights'] =>
	events
		.flatMap(({ name, startsAt, status, with: by }) =>
			startsAt && !isCancelled({ status }) ? [{ night: nightLabel(asShowDate(startsAt)), name, with: by }] : []
		)
		.slice(0, NIGHTS);

/**
 * What a venue's card shows, but for its cover, and the version that names the card: a hash of all of it, its card
 * colors too. Its events change apart from its record, so no one record's CID names it. Each night says which party puts
 * it on.
 */
export function venueCard(
	{ name, address, cardColors }: Pick<VenueView, 'name' | 'address' | 'cardColors'>,
	events: ListedEvent[]
) {
	const props = {
		name,
		kind: 'Venue',
		place: addressLabel(address),
		nights: nights(events.map((event) => ({ ...event, with: event.party.name }))),
		colors: cardColors
	} satisfies Omit<SpaceCardProps, 'picture'>;

	return { props, version: versionOf({ props }) };
}

/**
 * What a party's card shows, but for its picture, and the version that names the card: a hash of all of it (its card
 * colors too), the picture by its blob. Only the events anyone may see are on it, whoever's page `events` were listed for, and each
 * says where it is.
 */
export function partyCard({ basics, cardColors }: Pick<PartyView, 'basics' | 'cardColors'>, events: EventSummary[]) {
	const visible = events.filter((event) => !event.draft && !event.private && !event.neverConfirmed);

	const props = {
		name: basics.name,
		kind: 'Party',
		place: placeLabel(basics.location),
		nights: nights(visible.map((event) => ({ ...event, with: event.venue }))),
		colors: cardColors
	} satisfies Omit<SpaceCardProps, 'picture'>;

	return { props, version: versionOf({ props, avatar: basics.avatar?.ref.$link ?? null }) };
}
