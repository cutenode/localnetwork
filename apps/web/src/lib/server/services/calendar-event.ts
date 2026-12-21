import { isPlainObject } from '@atproto/lex-data';
import type { JsonObject } from '@atproto/lex-json';
import type { EventMedia } from '#lib/types.ts';

export const GEO = 'community.lexicon.location.geo';

/** The name this app gives a night's ticket link, which tells it apart from links other apps add to the same event. */
export const TICKETS = 'Tickets';

/** A calendar event as this app writes it. */
export type CalendarEvent = JsonObject & { startsAt: string; endsAt?: string; status: string };

/** What this app says about a night in its `community.lexicon.calendar.event`, whether it's a show or a party's event. */
export type CalendarNight = {
	name: string;
	description?: string;
	startsAt: string;
	endsAt?: string;
	/** One of the calendar event's status tokens (EVENT_STATUS). */
	status: string;
	/** Where it is: an address and coordinates (ADDRESS, GEO), and any other location the lexicon takes. */
	locations: JsonObject[];
	/** Its links, the ticket link (named TICKETS) first. */
	uris: { uri: string; name: string }[];
	/** Its pictures (`#media`), which a show never has. */
	media?: EventMedia[];
	createdAt: string;
};

/**
 * The `community.lexicon.calendar.event` for `night`, in person, over `base` (the event as it is now, when another
 * calendar app may have added to it) so what it added stays. The end is replaced, and gone when `night` has none. Of
 * the links, this app's ticket link is replaced (or dropped) and other apps' links follow `night`'s, without repeating
 * one of them. A description and pictures are only ever added, since a show never writes them.
 */
export function calendarEvent(night: CalendarNight, base: JsonObject | null = null): CalendarEvent {
	const { endsAt, description, uris, media, ...rest } = night;
	const event: CalendarEvent = { ...base, ...rest, mode: 'community.lexicon.calendar.event#inperson' };

	const added = (Array.isArray(base?.uris) ? base.uris : []).filter(
		(link) => isPlainObject(link) && link.name !== TICKETS && !uris.some((own) => own.uri === link.uri)
	);

	const links = [...uris, ...added];

	delete event.endsAt;
	delete event.uris;

	if (endsAt) event.endsAt = endsAt;

	if (links.length) event.uris = links;

	if (description) event.description = description;

	if (media) event.media = media;

	return event;
}
