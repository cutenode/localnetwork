import type { EventRecord, ShowView } from './types';
import type { VenueOption } from './venues';

/**
 * Someone on an event's lineup as its page shows them: their name, their page when they have one (a DJ's profile; acts
 * get theirs later), what the lineup editor puts in its field for them, and their set times on the venue's clock.
 */
/**
 * The parties a list left out because their spaces can't be read right now: the names of the published ones, which
 * anyone can see, and how many drafts, whose names only their people and staff see.
 */
export type UnreadableParties = { names: string[]; others: number };

/** How many parties `unreadable` holds. */
export const leftOut = (unreadable: UnreadableParties): number => unreadable.names.length + unreadable.others;

export type LineupEntry = { name: string; href: string | null; value: string; start?: string; end?: string };

/** The roles an event's pictures take here: a portrait flyer shown whole, the 3:2 card image and the square one. */
export const MEDIA_ROLES = ['flyer', 'header', 'thumbnail'] as const;

export type MediaRole = (typeof MEDIA_ROLES)[number];

/** The most pictures an event holds, as `community.lexicon.calendar.event`'s `media` allows. */
export const MEDIA_MAX = 16;

/** The most one save can send: the server's BODY_SIZE_LIMIT (40M in apps/web/Dockerfile, in adapter-node's 1024s). */
export const SAVE_MAX_BYTES = 40 * 1024 * 1024;

/** Why a save over SAVE_MAX_BYTES can't go through, said before it's sent and by the server if it's sent anyway. */
export const SAVE_TOO_LARGE = 'Images in one save can add up to 40 MB. Save some, then add the rest.';

/**
 * One of an event's pictures as its page draws it: where it's served from (through the event, so a private one's
 * stays behind its link), its role, its alt text (empty for a decorative one) and its size in pixels.
 */
export type EventPicture = { cid: string; src: string; role: string; alt: string; width?: number; height?: number };

/** An event as its page draws it. The link token never reaches the page; its people get the whole link instead. */
export type EventPageView = Pick<
	EventRecord,
	'name' | 'description' | 'startsAt' | 'endsAt' | 'tickets' | 'status' | 'cardColors'
> & {
	/** Its record key, which its generated cover is seeded from, so the cover stays put when it's renamed. */
	rkey: string;
	audience: 'public' | 'private';
	venue: VenueOption | null;
	/** The IANA time zone its times are on: its venue's, or while it has none, its own. Null for a venue with no location. */
	timeZone: string | null;
	/** Whether the venue has confirmed it, the only standing a page shows besides waiting for the venue (ADR 0014). */
	confirmed: boolean;
	/** Its night ended while it waited for the venue, which only its party's people see. */
	neverConfirmed: boolean;
	lineup: LineupEntry[];
	/** Its pictures, in the order its hosts put them. */
	media: EventPicture[];
};

/** What a guest can say here about an event they'll be at, as the event page offers it. */
export const RSVP_ANSWERS = ['going', 'interested'] as const;

export type RsvpAnswer = (typeof RSVP_ANSWERS)[number];

/**
 * How many guests are going to an event and interested in it, from any calendar app, and the viewer's own answer (null
 * when they're signed out, haven't answered, or answered something else in another app, like not going).
 */
export type RsvpState = { going: number; interested: number; answer: RsvpAnswer | null };

/** One of a party's events as its page lists it. Its people also see its drafts, private ones and ones never confirmed, marked. */
export type EventSummary = Pick<EventRecord, 'name' | 'startsAt' | 'status'> & {
	/** Its record key, which its generated cover is seeded from. */
	rkey: string;
	href: string;
	venue: string | null;
	draft: boolean;
	private: boolean;
	neverConfirmed: boolean;
};

/**
 * A party's event as a list of upcoming ones shows it, beside announced shows: its page, its party's and venue's, and
 * whether the venue has confirmed it. `distanceKm` is how far its venue is from the place the list is near.
 */
export type ListedEvent = Pick<EventRecord, 'name' | 'endsAt' | 'status' | 'tickets'> & {
	kind: 'event';
	uri: string;
	href: string;
	startsAt: string;
	party: { name: string; href: string };
	venue: { name: string; href: string; locality?: string };
	confirmed: boolean;
	distanceKm?: number;
};

/** A row of a list of upcoming nights: a show a performer announced, or a party's event. */
export type Listing = ShowView | ListedEvent;
