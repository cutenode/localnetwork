import { TID } from '@atproto/common-web';
import { z } from 'zod';
import { writerLangs } from '#lib/locale.ts';
import { CALENDAR_EVENT, COLLECTION } from '#lib/nsid.ts';
import { ADDRESS } from '#lib/places.ts';
import { EVENT_STATUS } from '#lib/shows.ts';
import { eventPagePath, spacePagePath } from '#lib/space-paths.ts';
import type { MediaRole } from '#lib/events.ts';
import type {
	CardColors,
	EventCredit,
	EventMedia,
	EventRecord,
	RecordLocation,
	VenueApprovalRecord,
	Viewer
} from '#lib/types.ts';
import { isWebUrl } from '#lib/web-url.ts';
import { isValidRecord, validateRecord } from '../atproto/lexicons';
import { recordCid, type StoredRecord } from '../atproto/repo-client';
import {
	parseSpaceRecordUri,
	parseSpaceUri,
	publicRecordUri,
	rkeyOf,
	sharedSpace,
	sharedSpaceKind,
	spaceRecordUri
} from '../atproto/spaces';
import { newToken, sameToken } from '../auth/session';
import { editedLangs } from '../langs';
import { parsePerformerUri } from '../performer-uri';
import { type Core, NotFoundError, UserError } from '../core';
import { nowIso } from '../db';
import type { Upload } from '../forms/sections';
import type { DirectoryRecord } from '../happyview/client';
import type { IndexedRepo } from '../happyview/indexed';
import {
	atVenue,
	isTimeZone,
	nextDay,
	nightEnd,
	nightsSince,
	venueEnd,
	venuePlace,
	venueTime,
	zoneOf
} from '../venue-time';
import { GroupDisconnectedError, GroupInactiveError } from '../groups/sessions';
import { SpaceUnavailableError } from '../sync/space-reader';
import { authorOf, recordAttribution } from './attributions';
import { type CalendarEvent, calendarEvent, GEO, TICKETS } from './calendar-event';
import type { CityPoints } from './city-points';
import { savedChanges } from './diff';
import type { PartyService } from './parties';
import type { PerformerService } from './performer-registry';
import type { ProfileService } from './profiles';
import { type PageInput, type SharedSpaces, STALE_PAGE } from './shared-spaces';
import type { EventStanding, VenueRules } from './venue-rules';
import type { VenueService, VenueView } from './venues';
import type { Written } from './written-records';

/**
 * When saving would move an event's times onto another clock (a venue picked in another time zone than the draft's,
 * another venue, or a new time zone for the draft): `clock` reads the times as entered on the new clock, and `instant`
 * keeps the moments they were, written on the new clock.
 */
export type ZoneChange = 'clock' | 'instant';

/**
 * An event as its party's people fill it in: times are on the venue's clock, or while there's no venue, the draft's
 * time zone's, and set times are on the night's date. A draft needs only a name; publishing needs a date, a venue and
 * a published party too.
 */
export type EventInput = {
	name: string;
	description?: string;
	/** YYYY-MM-DD and HH:MM, on the event's clock. An end at or before the start is the next day. */
	date?: string;
	start?: string;
	end?: string;
	/** The venue's space. */
	venue?: string;
	/**
	 * The IANA time zone a draft without a venue keeps its times on. Left out, it stays as saved, or a new draft gets its
	 * party's area's zone, else its creator's, else UTC. A venue's clock replaces it.
	 */
	timeZone?: string;
	/** What to do when saving moves the times onto another clock; without it, such a save is refused (ZoneChangeError). */
	zoneChange?: ZoneChange;
	tickets?: string;
	audience: 'public' | 'private';
	/** The owner's own card colors, or none for the ones its cover gives. */
	cardColors?: CardColors;
	/** Each performer's profile or act listing URI, with set times on the venue's clock. */
	lineup?: { performer: string; start?: string; end?: string }[];
	/** Its pictures, in order. Left out, it has none. */
	media?: MediaInput[];
	/** Whether this save publishes it. A draft stays one until a save publishes it. */
	publish: boolean;
};

/**
 * One of an event's pictures as its form sends it: one it holds, by its CID, or a new upload with its size in pixels,
 * either with its role and alt text (none for a decorative one).
 */
export type MediaInput = { role: MediaRole; alt?: string } & (
	| { keep: string }
	| { upload: Upload & { width: number; height: number } }
);

/** Saving an event: its form, and the version of the event the form was opened on. */
export type EventPageInput = EventInput & Pick<PageInput, 'swap'>;

export type EventView = {
	uri: string;
	/** The party's space. */
	space: string;
	rkey: string;
	record: EventRecord;
	cid: string;
	venue: VenueView | null;
	approved: boolean;
	/**
	 * How the venue shows it: listed or not, and Confirmed or waiting for the venue. A draft, a private event or one that
	 * was never confirmed is never listed.
	 */
	standing: EventStanding;
	/**
	 * Whether its night is over, as of when it was read: when the venue's nights end (6:00 unless it set another time),
	 * the next morning on its clock (nightEnd).
	 */
	over: boolean;
	/**
	 * Published and still waiting for the venue when its night ended. It leaves listings, and only its party's people
	 * and staff can open it.
	 */
	neverConfirmed: boolean;
};

/** An event as read from its party's space, before its venue and standing are looked up. */
type ReadEvent = Pick<EventView, 'uri' | 'space' | 'rkey' | 'record' | 'cid'>;

/** Whether the venue has approved an event, by the events it approved, read from its space. */
type Approvals = (venue: string) => Promise<Set<string>>;

/** What an event's form fills in, which every save rebuilds. */
type EventFields = Omit<EventRecord, 'status' | 'linkToken' | 'publishedAt' | 'createdBy' | 'createdAt' | 'updatedAt'>;

/**
 * Whose change a calendar copy's write is attributed to in the party's space: who made it, and whether as staff. The
 * root's own upkeep counts as staff's, and so does what a venue does, since the party never learns who at the venue did
 * it (blocks are silent, ADR 0014). The audit log has them.
 */
type CopyCause = { did: string; staff: boolean };

/** An event's times and its lineup's, on one clock. */
type Times = { startsAt?: string; endsAt?: string; lineup: EventCredit[] };

/**
 * Refuses a save that would move the event's times onto another clock without saying how (`zoneChange`). `options`
 * has the start each choice would save, on the new clock, for the editor to ask with.
 */
export class ZoneChangeError extends UserError {
	constructor(
		readonly from: string,
		readonly to: string,
		readonly options: Record<ZoneChange, string>
	) {
		super(`The times move from ${from} to ${to}. Keep them as entered, or at the same moments?`);
		this.name = 'ZoneChangeError';
	}
}

/** The venue's time zone, from its coordinates, or null when it has none yet. */
export const venueZone = ({ geo }: VenueView) => (geo ? zoneOf(venuePlace(geo)) : null);

/** The night's times and the lineup's from what was entered, on `zone`'s clock. */
function readTimes(input: EventInput, date: string, start: string, zone: string): Times {
	const lineup = (input.lineup ?? []).map(({ performer, start: set, end }): EventCredit => {
		if (!set) return { performer };
		// A set that starts before the night does is after midnight.
		const day = set < start ? nextDay(date) : date;

		return { performer, startsAt: venueTime(day, set, zone), ...(end && { endsAt: venueEnd(day, set, end, zone) }) };
	});

	return {
		startsAt: venueTime(date, start, zone),
		...(input.end && { endsAt: venueEnd(date, start, input.end, zone) }),
		lineup
	};
}

/** The same moments as `times`, written on `zone`'s clock. */
const onClock = ({ startsAt, endsAt, lineup }: Times, zone: string): Times => ({
	...(startsAt && { startsAt: atVenue(startsAt, zone) }),
	...(endsAt && { endsAt: atVenue(endsAt, zone) }),
	lineup: lineup.map((credit) => ({
		performer: credit.performer,
		...(credit.startsAt && { startsAt: atVenue(credit.startsAt, zone) }),
		...(credit.endsAt && { endsAt: atVenue(credit.endsAt, zone) })
	}))
});

/** A datetime's instant, so the same moment on two clocks compares equal. */
const instant = (value: string | undefined) => (value === undefined ? undefined : Date.parse(value));

/** Every moment in `times`, to tell whether two readings land on the same ones. */
const moments = ({ startsAt, endsAt, lineup }: Times) =>
	[startsAt, endsAt, ...lineup.flatMap((credit) => [credit.startsAt, credit.endsAt])].map(instant).join();

const isPrivate = (record: Pick<EventRecord, 'audience'>) => record.audience !== 'public';

/** When an event starts, as an instant, or after every dated one for a draft without a date. */
const startOf = ({ record }: EventView) => (record.startsAt ? Date.parse(record.startsAt) : Infinity);

/**
 * Events by when they start, as instants, since stored starts carry their venue's offset and so don't sort as text,
 * with undated drafts last, then by URI, compared as code units the way a page's cursor compares them
 * (upcomingListings).
 */
const soonestFirst = (events: EventView[]) =>
	events.toSorted((a, b) => startOf(a) - startOf(b) || Number(a.uri > b.uri) - Number(a.uri < b.uri));

/** Whether a save of the event could change its calendar copy: only a published public one is ever listed. */
const isOnCalendar = (record: EventRecord) => !!record.publishedAt && !isPrivate(record);

/** What listed() reads of a calendar copy: when it starts, and the links calendarCopy wrote into it. */
const copyLinks = z.object({
	startsAt: z.string(),
	locations: z.array(z.object({ uri: z.string().optional() })).default([]),
	uris: z.array(z.object({ uri: z.string() })).default([])
});

/**
 * The public copy of a listed event (its standing's `listed`: published, public, not never confirmed, and under Venue
 * approves only once confirmed), a `community.lexicon.calendar.event` the root keeps in its own repo under the
 * event's key, so other calendar apps can show it and guests' RSVPs have a record to answer: its name, what it's about,
 * its times with the venue's offset, its status, the venue's address, coordinates and page, and its ticket link and
 * page here, and its pictures. Null for any other event, which has none: a private one since anyone can read it, and one the venue
 * doesn't list since the copy would list it anyway.
 */
export function calendarCopy(event: EventView, publicUrl: string): CalendarEvent | null {
	const { record, venue } = event;

	// A listed event always has a start and a venue, which publishing checks (EventService.fields).
	if (!event.standing.listed || !venue || !record.startsAt || !record.publishedAt) return null;
	// SAFETY: events are only read from a party space under the root.
	const party = parseSpaceUri(event.space)!;
	const { name } = venue;

	return calendarEvent({
		name: record.name,
		description: record.description,
		startsAt: record.startsAt,
		endsAt: record.endsAt,
		status: record.status ?? EVENT_STATUS.scheduled,
		locations: [
			{ ...venue.address, $type: ADDRESS, name },
			...(venue.geo ? [{ ...venue.geo, $type: GEO, name }] : []),
			{ $type: `${CALENDAR_EVENT}#uri`, uri: `${publicUrl}${spacePagePath('venue', venue.skey, name)}`, name }
		],
		uris: [
			...(record.tickets ? [{ uri: record.tickets, name: TICKETS }] : []),
			{ uri: `${publicUrl}${eventPagePath(party.skey, event.rkey, record.name)}`, name: 'Local Network' }
		],
		media: record.media,
		createdAt: record.publishedAt
	});
}

/**
 * A party's events, each a root-written record in the party's space. People with events.manage create, edit, publish
 * and cancel them; people with venue.approve at the venue approve them, as a record in the venue's own space. An event
 * starts as a draft unless it's published as it's created, and a draft is only its party's people's and staff's to
 * see. How the venue shows a published event follows its rules (VenueRules): its mode, its approval, and whether it
 * blocks the party or a performer. Its calendar copy (calendarCopy) follows: each save and approval keeps it in step,
 * and reconcileCalendarCopies catches what changes without one.
 */
export class EventService {
	constructor(
		private readonly core: Core,
		private readonly sharedSpaces: SharedSpaces,
		private readonly venues: Pick<VenueService, 'bySpace'>,
		private readonly rules: VenueRules,
		private readonly performers: Pick<PerformerService, 'byRef'>,
		private readonly parties: Pick<PartyService, 'bySpace'>,
		private readonly profiles: Pick<ProfileService, 'get'>,
		private readonly points: Pick<CityPoints, 'pointOf'>,
		/** The root's public records as HappyView has them, where listed() finds the calendar copies. */
		private readonly repos: Pick<IndexedRepo, 'listAll'>,
		/** The site's address, which the calendar copy links the event's and venue's pages by. */
		private readonly publicUrl: string
	) {}

	/** Creates an event in the party's space, and returns its URI. Needs events.manage. A private one gets a link token. */
	async create(actor: Viewer, party: string, input: EventInput): Promise<string> {
		let uri = '';
		let onCalendar = false;
		const by: CopyCause = { did: actor.did, staff: false };

		await this.sharedSpaces.change(party, async (live) => {
			if (live.kind !== 'party') throw new NotFoundError('That party does not exist');
			const actingAs = this.sharedSpaces.authorize(actor, live, 'events.manage');
			by.staff = actingAs !== 'member';
			const now = nowIso();
			const fields = await this.fields(party, input, input.publish, actor.did);

			const record = validateRecord(COLLECTION.event, {
				...fields,
				status: EVENT_STATUS.scheduled,
				...(isPrivate(input) && { linkToken: newToken() }),
				...(input.publish && { publishedAt: now }),
				createdBy: actor.did,
				createdAt: now,
				updatedAt: now
			});

			const rkey = TID.nextStr();
			uri = spaceRecordUri(party, live.root.did, COLLECTION.event, rkey);
			await live.root.putSpaceRecord({ space: party, collection: COLLECTION.event, rkey, record });

			const summary = `Created ${fields.name}${input.publish ? '' : ' as a draft'}`;

			await this.sharedSpaces.record(actor, actingAs, 'event.create', party, summary, { event: uri });
			onCalendar = isOnCalendar(record);
		});

		if (onCalendar) await this.syncCopy(uri, by);
		this.core.logger.info('created an event', { uri, published: input.publish });

		return uri;
	}

	/**
	 * Saves an event over the version its form was opened on, and publishes it when asked. Needs events.manage. Moving a
	 * published event's start marks it rescheduled; making it private gives it a link token, and making it public drops
	 * it.
	 */
	async update(actor: Viewer, uri: string, input: EventPageInput): Promise<void> {
		await this.change(actor, uri, input.swap, 'event.update', async (current, party) => {
			const publishedAt = current.publishedAt ?? (input.publish ? nowIso() : undefined);
			const fields = await this.fields(party, input, !!publishedAt, current.createdBy, current);
			// Only a published event's start was seen by anyone, so only moving that one reschedules it.
			const moved = !!current.publishedAt && instant(fields.startsAt) !== instant(current.startsAt);
			const status = current.status === EVENT_STATUS.cancelled || !moved ? current.status : EVENT_STATUS.rescheduled;

			return {
				// Built from the form, so a field it left empty goes; who made it and when stay.
				record: {
					...fields,
					status,
					...(isPrivate(input) && { linkToken: current.linkToken ?? newToken() }),
					...(publishedAt && { publishedAt }),
					createdBy: current.createdBy,
					createdAt: current.createdAt,
					updatedAt: current.updatedAt
				},
				summary: `${publishedAt === current.publishedAt ? 'Updated' : 'Published'} ${fields.name}`
			};
		});
	}

	/** Cancels an event, which stays listed as cancelled. Needs events.manage. */
	async cancel(actor: Viewer, uri: string, swap: string): Promise<void> {
		await this.change(actor, uri, swap, 'event.update', async (current) => ({
			record: { ...current, status: EVENT_STATUS.cancelled },
			summary: `Cancelled ${current.name}`
		}));
	}

	/**
	 * Gives a private event a new link token, so its old link stops opening it (ADR 0015). Needs events.manage. It goes
	 * over whatever version is current, since nothing else in the event changes.
	 */
	async resetLink(actor: Viewer, uri: string): Promise<void> {
		await this.change(actor, uri, null, 'event.resetLink', async (current) => {
			if (!isPrivate(current)) throw new UserError('Only a private event has a link to reset');

			return { record: { ...current, linkToken: newToken() }, summary: `Reset the link to ${current.name}` };
		});

		this.core.logger.info("reset a private event's link", { uri });
	}

	/** The venue confirms a published event naming it. Needs venue.approve at the event's venue. */
	async approve(actor: Viewer, uri: string): Promise<void> {
		const event = await this.get(uri);
		// A draft names no venue to anyone outside its party yet.
		const venue = event?.record.publishedAt && event.record.venue;

		if (!event || !venue) throw new NotFoundError('That event does not exist');

		await this.sharedSpaces.change(venue, async (live) => {
			const actingAs = this.sharedSpaces.authorize(actor, live, 'venue.approve');

			if ((await this.approvedAt(venue)).has(uri)) return;

			const record = validateRecord(COLLECTION.venueApproval, {
				event: uri,
				approvedBy: actor.did,
				createdAt: nowIso()
			});

			const rkey = TID.nextStr();

			await live.root.putSpaceRecord({ space: venue, collection: COLLECTION.venueApproval, rkey, record });
			await this.sharedSpaces.record(actor, actingAs, 'event.approve', venue, `Confirmed ${event.record.name}`, {
				event: uri
			});
		});

		// Under Venue approves, confirming it lists it.
		await this.syncCopy(uri, this.upkeep());
	}

	/**
	 * Any event, drafts and private ones too, for its party's people and staff, read from its party's space, with its
	 * standing from its venue's.
	 */
	get(uri: string): Promise<EventView | null> {
		return this.read(uri, (venue) => this.approvedAt(venue));
	}

	/**
	 * The event as a visitor opens it from a link, signed in or not: a published public one for anyone, a published
	 * private one only with its link's token (ADR 0015). Anything else, or one never confirmed, is as if it weren't
	 * there.
	 */
	async open(uri: string, token: string | null): Promise<EventView | null> {
		const event = await this.get(uri);

		if (!event?.record.publishedAt || event.neverConfirmed) return null;

		if (isPrivate(event.record) && !sameToken(event.record.linkToken, token)) return null;

		return event;
	}

	/**
	 * A party's events, drafts and private ones too, read from its space, soonest first and undated drafts last. Each
	 * venue's approvals are read once.
	 */
	async ofParty(party: string): Promise<EventView[]> {
		return soonestFirst(await this.partyEvents(party, this.approvals(), () => true));
	}

	/**
	 * The published events naming the venue that are waiting for the venue and whose night isn't over, soonest first,
	 * for the people who approve them, private ones too. Every party's space is read, once each. With `unreadable`, a
	 * party whose space can't be read right now is left out and added to it; without, the list fails.
	 */
	async waiting(venue: string, unreadable?: Set<string>): Promise<EventView[]> {
		const approvals = this.approvals();

		const naming = (record: EventRecord) =>
			record.venue === venue && !!record.publishedAt && record.status !== EVENT_STATUS.cancelled;

		const parties = await this.partySpaces();

		const events = await Promise.all(
			parties.map((party) => this.unlessUnreadable(party, unreadable, () => this.partyEvents(party, approvals, naming)))
		);

		return soonestFirst(events.flatMap((read) => read ?? [])).filter((event) => !event.approved && !event.over);
	}

	/**
	 * The events listed now, at `venue` or anywhere, soonest first: published, public, listed under their venue's rules,
	 * cancelled ones too, until their night is over. Waiting for the venue or Confirmed is in each one's standing. They're
	 * found from the root's calendar copies, which only listed events have (calendarCopy), and each is read from its
	 * party's space for what its copy doesn't hold, such as whether the venue confirmed it. With `unreadable`, the events
	 * of a party whose space can't be read right now are left out and the party added to it; without, the list fails, as
	 * a link preview card, which is kept, must.
	 */
	async listed(venue?: string, unreadable?: Set<string>): Promise<EventView[]> {
		const since = Date.parse(nightsSince(Date.now()));
		const copies = await this.repos.listAll(this.core.rootDid, CALENDAR_EVENT, { strict: true });
		const approvals = this.approvals();

		const events = await Promise.all(
			copies.flatMap((copy) => {
				const event = this.copied(copy, since, venue);

				return event ? [this.unlessUnreadable(event.party, unreadable, () => this.read(event.uri, approvals))] : [];
			})
		);

		return soonestFirst(events.filter((event): event is EventView => !!event?.standing.listed && !event.over));
	}

	/**
	 * Runs `next` on the event's current record, then writes what it returns, over the version `swap` names unless it's
	 * null. The audit entry has what changed, field by field, but never the link token.
	 */
	private async change(
		actor: Viewer,
		uri: string,
		swap: string | null,
		action: 'event.update' | 'event.resetLink',
		next: (current: EventRecord, party: string) => Promise<{ record: EventRecord; summary: string }>
	): Promise<void> {
		const ref = this.partyEvent(uri);

		if (!ref) throw new NotFoundError('That event does not exist');
		const { party } = ref;
		let onCalendar = false;
		const by: CopyCause = { did: actor.did, staff: false };

		await this.sharedSpaces.change(party, async (live) => {
			const actingAs = this.sharedSpaces.authorize(actor, live, 'events.manage');
			by.staff = actingAs !== 'member';

			const stored = await live.root.getSpaceRecord({
				space: party,
				repo: live.root.did,
				collection: COLLECTION.event,
				rkey: ref.rkey
			});

			if (!stored || !isValidRecord<EventRecord>(COLLECTION.event, stored.value))
				throw new NotFoundError('That event does not exist');

			if (swap !== null && stored.cid !== swap) throw new UserError(STALE_PAGE, 409);
			const { record, summary } = await next(stored.value, party);
			const value = validateRecord(COLLECTION.event, { ...record, updatedAt: nowIso() });
			const changes = savedChanges(stored.value, value).filter((change) => change.field !== 'linkToken');

			await live.root.putSpaceRecord({ space: party, collection: COLLECTION.event, rkey: ref.rkey, record: value });
			await this.sharedSpaces.record(actor, actingAs, action, party, summary, { event: uri }, changes);
			onCalendar = isOnCalendar(stored.value) || isOnCalendar(value);
		});

		if (onCalendar) await this.syncCopy(uri, by);
	}

	/**
	 * Brings the calendar copy of every published event, or of each one at `venue`, in line with how it's listed now, and
	 * returns how many it wrote or deleted. Only where the root's repo differs is anything written, so running it again
	 * changes nothing. It catches what changes listing without a save of the event's own: its night ending while it
	 * waited for the venue, and the venue's mode or blocks. It runs at startup, every hour and after a venue's settings
	 * change, as the root's own upkeep.
	 */
	async reconcileCalendarCopies(venue?: string): Promise<number> {
		const root = await this.core.root();
		// The root's own repo: a copy the directory lacks would stay public once the event isn't listed. It could be the
		// directory's once a re-read that says it finished has read the account (LOC-1129).
		// ast-grep-ignore: no-direct-pds-read
		const stored = new Map((await root.listRecords(CALENDAR_EVENT)).map(({ uri, cid }) => [uri, cid]));
		const approvals = this.approvals();
		const published = (record: EventRecord) => !!record.publishedAt && (!venue || record.venue === venue);
		let changed = 0;

		// One read of each party's space, which is fine at launch size.
		for (const party of await this.partySpaces()) {
			let events: EventView[];

			try {
				events = await this.partyEvents(party, approvals, published);
			} catch (error) {
				// Its copies stay as they are until a later run can read it.
				this.core.logger.warn("could not read a party's events to keep their calendar copies", { err: error, party });
				continue;
			}

			for (const event of events) {
				const held = stored.get(publicRecordUri(root.did, CALENDAR_EVENT, event.rkey)) ?? null;

				if (await this.keepCopy(event, this.upkeep(), held)) changed++;
			}
		}

		if (changed) this.core.logger.info('brought calendar copies in line with their listing', { venue, changed });

		return changed;
	}

	private upkeep(): CopyCause {
		return { did: this.core.rootDid, staff: true };
	}

	/** Keeps the event's calendar copy in step after a change to it, made `by` whoever made the change. */
	private async syncCopy(uri: string, by: CopyCause): Promise<void> {
		// SAFETY: the change before this indexed the event.
		await this.keepCopy((await this.get(uri))!, by);
	}

	/**
	 * Writes the event's calendar copy as it should be now (calendarCopy), or deletes it when it should have none, and
	 * says whether it did: not when `stored`, the CID the root's repo holds under its key (null for none, read from the
	 * repo when left out), is already that. Each write is made for the party, so it's attributed in the party's space
	 * to `by` (decision Q28a), hidden when they are in it.
	 */
	private async keepCopy(event: EventView, by: CopyCause, stored?: string | null): Promise<boolean> {
		const copy = calendarCopy(event, this.publicUrl);
		const record = copy && validateRecord(CALENDAR_EVENT, copy);
		const root = await this.core.root();
		const ref = { collection: CALENDAR_EVENT, rkey: event.rkey };
		// The root's own repo, for the same reason as reconcileCalendarCopies.
		const held = stored === undefined ? ((await root.getRecord(ref))?.cid ?? null) : stored;

		if (held === (record && (await recordCid(record)))) return false;
		let write: Written;

		if (record) {
			const { uri, cid } = await root.putRecord({ ...ref, record });
			write = { record: uri, cid, action: held ? 'update' : 'create' };
		} else {
			await root.deleteRecord(ref);
			write = { record: publicRecordUri(root.did, CALENDAR_EVENT, event.rkey), action: 'delete' };
		}

		const person = (await this.sharedSpaces.live(event.space)).people.get(by.did);

		await recordAttribution(this.core, event.space, event.space, {
			...write,
			via: 'root',
			...authorOf(by, person, by.staff)
		});

		this.core.logger.info("kept an event's calendar copy in step", { uri: event.uri, written: !!record });

		return true;
	}

	/**
	 * The record's fields from what was filled in, checked: real performers, a web link, a known time zone, a venue with
	 * a location for any times on its clock, and when it's `published`, a date, a venue and a published party, so it
	 * never shows a draft party. `current` is the event as saved, for an update: times entered on its clock that would
	 * land on other moments on the new one need `input.zoneChange`.
	 */
	private async fields(
		party: string,
		input: EventInput,
		published: boolean,
		creator: string,
		current?: EventRecord
	): Promise<EventFields> {
		const name = input.name.trim();

		if (!name) throw new UserError('Give the event a name');
		const venue = input.venue ? await this.venues.bySpace(input.venue) : null;

		if (input.venue && !venue) throw new UserError('Pick a venue');

		if (published) {
			if (!(input.date && venue)) throw new UserError('Add a date and a venue to publish it');

			if (!(await this.parties.bySpace(party))?.publishedAt) throw new UserError('Publish the party first');
		}

		if (input.tickets && !isWebUrl(input.tickets))
			throw new UserError('Use a full web address for tickets, starting with https://');

		if (input.timeZone && !isTimeZone(input.timeZone)) throw new UserError('Pick a time zone from the list');
		const { date, start } = input;

		for (const set of input.lineup ?? []) {
			if (!(await this.isPerformer(set.performer)))
				throw new UserError('Someone on the lineup is no longer on the site');

			if (set.start && !date) throw new UserError("Add the night's date before set times");
		}

		// The venue's clock, or while there's no venue, the draft's own time zone.
		const draftZone = venue ? null : (input.timeZone ?? current?.timeZone ?? (await this.homeZone(party, creator)));
		const zone = venue ? venueZone(venue) : draftZone;
		let times: Times = { lineup: (input.lineup ?? []).map(({ performer }) => ({ performer })) };

		if (date || start) {
			if (!date || !start) throw new UserError('Add the date and when it starts');

			if (!zone) throw new UserError("That venue has no location yet, so its clock isn't known");
			times = readTimes(input, date, start, zone);
			// The times were entered on the clock the event was on, so moving it to another must not shift them unasked.
			const before = current && (await this.clockOf(current));

			if (before && before !== zone) {
				const kept = onClock(readTimes(input, date, start, before), zone);

				if (moments(kept) !== moments(times)) {
					if (!input.zoneChange)
						throw new ZoneChangeError(before, zone, {
							clock: venueTime(date, start, zone),
							instant: atVenue(venueTime(date, start, before), zone)
						});

					if (input.zoneChange === 'instant') times = kept;
				}
			}
		}

		const { lineup, ...when } = times;
		const description = input.description?.trim();
		// Last, so a refused save uploads nothing.
		const media = await this.media(input.media ?? [], current?.media ?? []);

		return {
			name,
			...(description && { description }),
			...editedLangs([description], current && { text: [current.description], langs: current.langs }, writerLangs()),
			...when,
			...(venue && { venue: venue.space }),
			...(draftZone && { timeZone: draftZone }),
			...(input.tickets && { tickets: input.tickets }),
			audience: input.audience,
			...(input.cardColors && { cardColors: input.cardColors }),
			...(lineup.length > 0 && { lineup }),
			...(media.length > 0 && { media })
		};
	}

	/**
	 * The event's pictures from its form: each one `current` holds that the form keeps, and each new upload, which the
	 * root uploads, since it writes the calendar copy whose repo the blob has to be in. A kept CID the event doesn't hold
	 * is dropped.
	 */
	private async media(input: MediaInput[], current: EventMedia[]): Promise<EventMedia[]> {
		const held = new Map(current.map((picture) => [picture.content.ref.$link, picture]));
		const media: EventMedia[] = [];

		for (const { role, alt, ...image } of input) {
			const picture: Omit<EventMedia, 'role'> | undefined =
				'keep' in image
					? held.get(image.keep)
					: {
							content: await (await this.core.root()).uploadBlob(image.upload.bytes, image.upload.mimeType),
							aspect_ratio: { width: image.upload.width, height: image.upload.height }
						};

			if (!picture) continue;
			const { alt: _replaced, ...kept } = picture;

			media.push({ ...kept, role, ...(alt && { alt }) });
		}

		return media;
	}

	/** The time zone an event's times are on: its venue's, or while it has none, its own, when it has one. */
	private async clockOf(event: EventRecord): Promise<string | null | undefined> {
		if (!event.venue) return event.timeZone;
		const venue = await this.venues.bySpace(event.venue);

		return venue && venueZone(venue);
	}

	/**
	 * The time zone a new venue-less draft starts on: its party's city's, else its creator's profile's, else UTC. A city
	 * counts once it has a point (`CityPoints`).
	 */
	async homeZone(party: string, creator: string): Promise<string> {
		const area = await this.locationZone((await this.parties.bySpace(party))?.basics.location);

		if (area) return area;

		return (await this.locationZone((await this.profiles.get(creator))?.record.basics.location)) ?? 'UTC';
	}

	/** The time zone of the city `location` names, from the city's point, or null when it has none. */
	private async locationZone(location: RecordLocation | undefined): Promise<string | null> {
		const point = await this.points.pointOf(location);

		return point ? zoneOf(point) : null;
	}

	/**
	 * Whether `uri` names a DJ's profile, an unclaimed DJ the root keeps, or an act that's on the site.
	 */
	private async isPerformer(uri: string): Promise<boolean> {
		const ref = parsePerformerUri(this.core.rootDid, uri);

		if (ref?.kind === 'dj') return true;

		if (ref?.kind === 'unclaimed')
			return !!(await this.core.db.selectFrom('unclaimedDj').select('uri').where('uri', '=', uri).executeTakeFirst());

		return ref?.kind === 'act' && (await this.performers.byRef(ref))?.kind === 'act';
	}

	/**
	 * The party space and key of the event `uri` names, or null when it names none: the root writes every event, in a
	 * party space under it.
	 */
	private partyEvent(uri: string): { party: string; rkey: string } | null {
		const ref = parseSpaceRecordUri(uri);
		const { rootDid } = this.core;

		const isEvent =
			ref?.authority === rootDid &&
			ref.author === rootDid &&
			ref.collection === COLLECTION.event &&
			sharedSpaceKind(ref.type) === 'party';

		return isEvent ? { party: sharedSpace(rootDid, 'party', ref.skey), rkey: ref.rkey } : null;
	}

	/** The root's event record read from `party`'s space, or null, with a warning, when it isn't a valid event. */
	private readEvent(party: string, { uri, cid, value }: StoredRecord): ReadEvent | null {
		if (isValidRecord<EventRecord>(COLLECTION.event, value))
			return { uri, space: party, rkey: rkeyOf(uri), record: value, cid };
		this.core.logger.warn('leaving out an event record that is not valid', { uri });

		return null;
	}

	/** The events the venue has approved, by URI: the root's approval records in the venue's space. */
	private async approvedAt(venue: string): Promise<Set<string>> {
		const records = await this.core.spaceReader.list({ space: venue, collection: COLLECTION.venueApproval });

		return new Set(
			records.flatMap(({ repo, value }) =>
				// Only the root writes approvals; one anyone else put in the space confirms nothing.
				repo === this.core.rootDid && isValidRecord<VenueApprovalRecord>(COLLECTION.venueApproval, value)
					? [value.event]
					: []
			)
		);
	}

	/** Reads each venue's approvals once, however many of the events a list reads are at it. */
	private approvals(): Approvals {
		const read = new Map<string, Promise<Set<string>>>();

		return (venue) => {
			const approved = read.get(venue) ?? this.approvedAt(venue);
			read.set(venue, approved);

			return approved;
		};
	}

	/** The event `uri` names, read from its party's space, with its standing from the approvals `approvals` reads. */
	private async read(uri: string, approvals: Approvals): Promise<EventView | null> {
		const ref = this.partyEvent(uri);

		if (!ref) return null;
		const { party, rkey } = ref;

		const stored = await this.core.spaceReader.get({
			space: party,
			repo: this.core.rootDid,
			collection: COLLECTION.event,
			rkey
		});

		const event = stored && this.readEvent(party, stored);

		return event ? this.toView(event, approvals) : null;
	}

	/** Every party's space, from the root's own list of the spaces it made. */
	private async partySpaces(): Promise<string[]> {
		const rows = await this.core.db.selectFrom('sharedSpace').select('spaceUri').where('kind', '=', 'party').execute();

		return rows.map((row) => row.spaceUri);
	}

	/** The party's events whose record `keep` takes, read from its space, each with its standing. */
	private async partyEvents(
		party: string,
		approvals: Approvals,
		keep: (record: EventRecord) => boolean
	): Promise<EventView[]> {
		const records = await this.core.spaceReader.list({ space: party, collection: COLLECTION.event });

		const views = records.flatMap((stored) => {
			// Only the root writes a party's events; a record anyone else put in the collection is none of them.
			const event = stored.repo === this.core.rootDid && this.readEvent(party, stored);

			return event && keep(event.record) ? [this.toView(event, approvals)] : [];
		});

		return Promise.all(views);
	}

	/**
	 * Runs `read` of `party`'s space. When the space can't be read right now (its host is down, or its group's session
	 * is gone) and the caller gave `unreadable`, it logs that, adds the party there and gives null, so a list shows the
	 * other parties' events. A party whose group account isn't active gives null for any list. Anything else fails it.
	 */
	private async unlessUnreadable<T>(
		party: string,
		unreadable: Set<string> | undefined,
		read: () => Promise<T>
	): Promise<T | null> {
		try {
			return await read();
		} catch (error) {
			const group = parseSpaceUri(party)?.authority;
			const isPartyGroup = (thrown: { group: string }) => thrown.group === group;

			// Every list leaves an inactive account's records out, as for a person's (ADR 0020), a card's too: it isn't
			// a gap that's gone in a few minutes.
			if (error instanceof GroupInactiveError && isPartyGroup(error)) return null;

			// A venue whose approvals can't be read fails the list: those are the root's own spaces, on its own host.
			const isPartyDown =
				(error instanceof SpaceUnavailableError && error.space === party) ||
				(error instanceof GroupDisconnectedError && isPartyGroup(error));

			if (!unreadable || !isPartyDown) throw error;

			// Once per party, however many of its events the list reads.
			if (!unreadable.has(party))
				this.core.logger.warn("leaving a party's events out of a list: its space can't be read right now", {
					err: error,
					party
				});
			unreadable.add(party);

			return null;
		}
	}

	/**
	 * The event a calendar copy is of, and its party's space, when its night can still be going at `since` and it's at
	 * `venue` (or anywhere, left out), from the links calendarCopy wrote into it: its page here names its party and its
	 * venue's page the venue. Null for any other copy.
	 */
	private copied(
		{ uri, value }: DirectoryRecord,
		since: number,
		venue?: string
	): { uri: string; party: string } | null {
		const copy = copyLinks.safeParse(value).data;

		if (!copy || Date.parse(copy.startsAt) < since) return null;

		// Each link to one of this site's `/<kind>/<key>/...` pages, as the parts of its path after the kind.
		const pages = (kind: 'party' | 'venue', links: { uri?: string }[]) => {
			const prefix = `${this.publicUrl}/${kind}/`;

			return links.flatMap(({ uri: link }) => (link?.startsWith(prefix) ? [link.slice(prefix.length).split('/')] : []));
		};

		const party = pages('party', copy.uris)[0]?.[0];
		const at = pages('venue', copy.locations)[0]?.[0];

		if (!party || (venue && at !== parseSpaceUri(venue)?.skey)) return null;
		const { rootDid } = this.core;
		const space = sharedSpace(rootDid, 'party', party);

		return { uri: spaceRecordUri(space, rootDid, COLLECTION.event, rkeyOf(uri)), party: space };
	}

	/** The event with its venue and how the venue shows it, which `approvals` says whether the venue confirmed. */
	private async toView(event: ReadEvent, approvals: Approvals): Promise<EventView> {
		const { record } = event;
		// SAFETY: events are only read from a party space under the root.
		const party = parseSpaceUri(event.space)!;

		const subjects = [
			`at://${this.core.rootDid}/${COLLECTION.listing}/${party.skey}`,
			...(record.lineup ?? []).map((credit) => credit.performer)
		];

		const space = record.venue;
		const venue = space ? await this.venues.bySpace(space) : null;
		const isApproved = !!space && (await approvals(space)).has(event.uri);
		const rules = space ? await this.rules.event(space, subjects, isApproved) : null;
		const confirmed = !!rules?.confirmed;
		// On the clock its times are on: its venue's, or a venue-less draft's own.
		const zone = venue ? venueZone(venue) : record.timeZone;
		const ends = record.startsAt && zone && nightEnd(record.startsAt, zone, venue?.nightEnds);
		const over = !!ends && Date.parse(ends) <= Date.now();
		const published = !!record.publishedAt;
		const neverConfirmed = over && published && !confirmed;
		const listed = !!rules?.listed && published && !isPrivate(record) && !neverConfirmed;

		return { ...event, venue, approved: isApproved, standing: { listed, confirmed }, over, neverConfirmed };
	}
}
