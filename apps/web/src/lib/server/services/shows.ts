import { TID } from '@atproto/common-web';
import { graphemeLen, utf8Len } from '@atproto/lex-data';
import type { JsonObject } from '@atproto/lex-json';
import { z } from 'zod';
import { type LatLng, toE6 } from '#lib/geo.ts';
import { CALENDAR_EVENT, COLLECTION } from '#lib/nsid.ts';
import { parsePerformerUri } from '#lib/server/performer-uri.ts';
import {
	EVENT_STATUS,
	PERFORMER_SHOWS,
	type ShowFormValues,
	showFormDefaults,
	venueClock,
	venueDay
} from '#lib/shows.ts';
import type { Location, PerformerLink, ShowEvent, ShowRecord, ShowView, StrongRef, Viewer } from '#lib/types.ts';
import { isValidRecord, validateRecord } from '../atproto/lexicons';
import { recordCid, xrpcErrorName } from '../atproto/repo-client';
import { parsePublicRecordUri } from '../atproto/spaces';
import { type Core, ForbiddenError, NotFoundError, UserError } from '../core';
import { nowIso } from '../db';
import type { BackfillFlags } from '../happyview/backfills';
import type { DirectoryShow, HappyViewClient } from '../happyview/client';
import { awaitIndexed, INDEX_WAIT_MS, type IndexedRepo, reindex } from '../happyview/indexed';
import { atVenue, venueEnd, venueTime, zoneOf } from '../venue-time';
import { ADDRESS, type CalendarEvent, calendarEvent, GEO, TICKETS } from './calendar-event';
import { writeOwn } from './own-repo';
import type { PerformerService } from './performer-registry';
import { actorRole } from './requests';

/** A venue's city, with the coordinates its clock is found from. */
export type Venue = Location & { latE6: number; lngE6: number };

/** A show as the announce form gives it. Times are on the venue's clock; an end at or before the start is the next day. */
export type ShowInput = {
	name: string;
	/** YYYY-MM-DD */
	date: string;
	/** HH:MM */
	start: string;
	end?: string;
	venue?: string;
	location: Venue;
	tickets?: string;
	cancelled: boolean;
};

/** An edit of the show at `rkey`, made over the versions of it and its calendar event (null: none) the form showed. */
export type ShowEdit = { rkey: string; showCid: string; eventCid: string | null };

export type ShowQuery = {
	/** Only these performers' shows, by their URIs. */
	performers?: string[];
	follower?: string;
	near?: LatLng;
	radiusKm?: number;
	sort?: 'date' | 'distance';
	limit?: number;
	cursor?: string;
};

const REAUTH = 'Sign in again to announce shows';

const CHANGED = 'This show changed since you opened it. Reload and try again.';

/** What the announce form reads back from a calendar event, which another app may have written or changed. */
const eventSchema = z.object({
	name: z.string(),
	createdAt: z.string(),
	startsAt: z.string().optional(),
	endsAt: z.string().optional(),
	status: z.string().optional(),
	locations: z
		.array(
			z.object({
				$type: z.string().optional(),
				name: z.string().optional(),
				locality: z.string().optional(),
				region: z.string().optional(),
				country: z.string().optional(),
				latitude: z.string().optional(),
				longitude: z.string().optional()
			})
		)
		.optional(),
	uris: z.array(z.object({ uri: z.string(), name: z.string().optional() })).optional()
});

type EventRecord = z.infer<typeof eventSchema>;

/** A record checked against its lexicon, or null when it doesn't fit. */
function readShow(value: JsonObject): ShowRecord | null {
	return isValidRecord<ShowRecord>(COLLECTION.show, value) ? value : null;
}

function readEvent(value: JsonObject): EventRecord | null {
	return isValidRecord(CALENDAR_EVENT, value) ? (eventSchema.safeParse(value).data ?? null) : null;
}

/** The longest event name listings show, as the show lexicon's name allows. */
const NAME = { graphemes: 120, bytes: 1200 };

/** A show's calendar event as `showEvent` reads it, which always has coordinates. */
type ReadEvent = ShowEvent & { location: { latE6: number; lngE6: number } };

/**
 * A show's calendar event as listings read it, or null when its lexicon doesn't allow it or it has no name that fits,
 * start, city or coordinates. The event is kept as its author wrote it, maybe in another app, so its times move to the
 * venue's clock and only a web ticket link is kept: listings make it clickable, and the lexicon's uri format also lets
 * javascript: in.
 */
export function showEvent(value: JsonObject): ReadEvent | null {
	const event = readEvent(value);
	const address = event?.locations?.find((place) => place.$type === ADDRESS);
	const geo = event?.locations?.find((place) => place.$type === GEO);
	const [lat, lng] = [Number(geo?.latitude || NaN), Number(geo?.longitude || NaN)];
	const city = address?.locality;
	const country = address?.country?.toUpperCase();
	const name = event?.name ?? '';
	const fits = name.length > 0 && graphemeLen(name) <= NAME.graphemes && utf8Len(name) <= NAME.bytes;
	const onEarth = Math.abs(lat) <= 90 && Math.abs(lng) <= 180;

	if (!event?.startsAt || !fits || !onEarth || !city || country?.length !== 2) return null;
	const place = { latE6: toE6(lat), lngE6: toE6(lng) };
	// The lexicon allows only times that parse.
	const zone = zoneOf(place);
	const endsAt = event.endsAt && atVenue(event.endsAt, zone);
	const tickets = event.uris?.find((link) => link.name === TICKETS)?.uri;

	return {
		name,
		startsAt: atVenue(event.startsAt, zone),
		...(endsAt && { endsAt }),
		...(address?.name && { venue: address.name }),
		location: { city, ...(address?.region && { region: address.region }), country, ...place },
		...(event.status && { status: event.status }),
		...(tickets && /^https?:\/\//i.test(tickets) && { tickets })
	};
}

/**
 * The `community.lexicon.calendar.event` for a show, over `previous` (the event as it is now, when editing) so what
 * other calendar apps added to it stays, unless it no longer fits the lexicon. A start that moves from `previous`'s
 * marks it rescheduled, and it stays rescheduled.
 */
export function eventRecord(input: ShowInput, previous?: JsonObject | null): CalendarEvent {
	const { location } = input;
	const before = previous ? readEvent(previous) : null;
	const startsAt = venueTime(input.date, input.start, zoneOf(location));
	const was = before?.startsAt;
	// Compared as instants: the same moment can be written with different offsets.
	const moved = before?.status === EVENT_STATUS.rescheduled || (!!was && Date.parse(was) !== Date.parse(startsAt));
	const address: JsonObject = { $type: ADDRESS, locality: location.city, country: location.country };
	const locations = [address];

	if (input.venue) address.name = input.venue;

	if (location.region) address.region = location.region;

	const geo: JsonObject = {
		$type: GEO,
		latitude: String(location.latE6 / 1e6),
		longitude: String(location.lngE6 / 1e6)
	};

	if (input.venue) geo.name = input.venue;
	locations.push(geo);

	return calendarEvent(
		{
			name: input.name,
			startsAt,
			...(input.end && { endsAt: venueEnd(input.date, input.start, input.end, zoneOf(location)) }),
			status: input.cancelled ? EVENT_STATUS.cancelled : moved ? EVENT_STATUS.rescheduled : EVENT_STATUS.scheduled,
			locations,
			uris: input.tickets ? [{ uri: input.tickets, name: TICKETS }] : [],
			createdAt: before?.createdAt ?? nowIso()
		},
		before && previous
	);
}

/** The show record for a written event: the performer, the event's version, and the copy of it listings read. */
export function showRecord(
	performer: string,
	ref: StrongRef,
	input: ShowInput,
	event: CalendarEvent,
	createdAt = nowIso()
): ShowRecord {
	const record: ShowRecord = {
		performer,
		event: ref,
		name: input.name,
		startsAt: event.startsAt,
		location: input.location,
		status: event.status,
		createdAt
	};

	if (event.endsAt) record.endsAt = event.endsAt;

	if (input.venue) record.venue = input.venue;

	if (input.tickets) record.tickets = input.tickets;

	return record;
}

/** The announce form's values for a show, from its calendar event as it is now. */
function formValues(event: ReadEvent): Omit<ShowFormValues, 'showCid' | 'eventCid'> {
	const { location } = event;

	return {
		name: event.name,
		date: venueDay(event.startsAt),
		start: venueClock(event.startsAt),
		end: event.endsAt ? venueClock(event.endsAt) : '',
		venue: event.venue ?? '',
		city: location.city,
		region: location.region ?? '',
		country: location.country,
		latE6: String(location.latE6),
		lngE6: String(location.lngE6),
		tickets: event.tickets ?? '',
		cancelled: event.status === EVENT_STATUS.cancelled
	};
}

/**
 * Shows performers announce. Each is a `community.lexicon.calendar.event`, so calendar apps can read it, beside a
 * `computer.localnetwork.show` with the same key that ties it to the performer. Listings read the event. A DJ
 * announces their own, in their own repo. HappyView indexes both
 * (happyview/src/lexicons/computer/localnetwork/show.index.ts and
 * happyview/dashboard/community.lexicon.calendar.event.ts), answers every listing, and is where the app reads them
 * back.
 */
export class ShowService {
	constructor(
		private readonly core: Core,
		private readonly performers: Pick<PerformerService, 'links' | 'link' | 'people'>,
		private readonly directory: HappyViewClient,
		private readonly indexed: IndexedRepo,
		private readonly indexWaitMs = INDEX_WAIT_MS,
		/** The app's, for pauseBackfills. */
		private readonly flags?: BackfillFlags
	) {}

	/** Upcoming shows, a page at a time, without those by accounts that aren't active. */
	async upcoming(query: ShowQuery): Promise<{ items: ShowView[]; cursor?: string }> {
		const { near } = query;

		const output = await this.directory.query('listShows', {
			inactive: this.core.accountStatuses.inactive(),
			performers: query.performers,
			follower: query.follower,
			latE6: near && toE6(near.lat),
			lngE6: near && toE6(near.lng),
			radiusKm: query.radiusKm && Math.round(query.radiusKm),
			sort: query.sort,
			limit: query.limit,
			cursor: query.cursor
		});

		const links = await this.performers.links(output.shows.flatMap((show) => this.performerOf(show) ?? []));

		return { items: output.shows.flatMap((show) => this.toView(show, links) ?? []), cursor: output.cursor };
	}

	/** The performer `uri` names' next shows, as many as its page lists. */
	async forPerformer(uri: string): Promise<ShowView[]> {
		return (await this.upcoming({ performers: [uri], limit: PERFORMER_SHOWS })).items;
	}

	/**
	 * A show announced for `performer`, as the announce form's values, read from HappyView: the calendar event as it is
	 * now, since another app may have changed it, or an empty form to write it again when it can't be read. Null when
	 * there's no such show. `actor` has to be the DJ.
	 */
	async values(actor: Viewer, performer: string, rkey: string): Promise<ShowFormValues | null> {
		await this.ownLink(actor, performer);
		const [show, event] = await this.stored(actor.did, rkey);
		const record = show && readShow(show.value);

		if (!show || record?.performer !== performer) return null;

		const listing = event && showEvent(event.value);

		return { ...(listing ? formValues(listing) : showFormDefaults), showCid: show.cid, eventCid: event?.cid ?? '' };
	}

	/**
	 * Of `did`'s shows in `shows`, the ones whose calendar event changed after the show copied it, as HappyView has
	 * the events. An event it doesn't have, or a HappyView that's down, reads as no change.
	 */
	async edited(did: string, shows: ShowView[]): Promise<string[]> {
		const own = shows.filter((show) => show.did === did && parsePublicRecordUri(show.record.event.uri)?.did === did);
		const events = await this.indexed.getRecords(own.map((show) => show.record.event.uri));

		return own.flatMap((show) => {
			const event = events.get(show.record.event.uri);

			return event && event.cid !== show.record.event.cid ? [show.uri] : [];
		});
	}

	/**
	 * Announces a show for `performer`, or makes `edit` to one of its shows: the calendar event and the show copying it.
	 * A new show is one write, so neither is ever left without the other. An edit only lands on the versions its form
	 * showed. The event's CID is worked out here, the way the PDS works it out.
	 */
	async save(actor: Viewer, performer: string, input: ShowInput, edit?: ShowEdit): Promise<StrongRef> {
		const link = await this.ownLink(actor, performer);
		const { did } = actor;
		const key = edit?.rkey ?? TID.nextStr();
		const uri = `at://${did}/${COLLECTION.show}/${key}`;
		const [show, event] = edit ? await this.stored(did, edit.rkey) : [null, null];
		const listed = show && readShow(show.value);

		if (edit && listed?.performer !== performer) throw new NotFoundError('That show does not exist');

		// The new event is built over the version HappyView has, so that has to be the one the form showed: a change
		// HappyView picked up while the form was open is refused here, before anything is written.
		if (edit && (show?.cid !== edit.showCid || (event?.cid ?? null) !== edit.eventCid)) {
			this.core.logger.info('a show or its event changed since its form was opened', { uri });
			throw new UserError(CHANGED, 409);
		}

		const written = validateRecord(CALENDAR_EVENT, eventRecord(input, event?.value));
		const eventRef = { uri: `at://${did}/${CALENDAR_EVENT}/${key}`, cid: await recordCid(written) };
		const copy = showRecord(performer, eventRef, input, written, listed?.createdAt);
		const record = validateRecord(COLLECTION.show, JSON.parse(JSON.stringify(copy)));

		await writeOwn(this.core, did, REAUTH, async (client) => {
			if (!edit)
				return client.applyWrites([
					{ action: 'create', collection: CALENDAR_EVENT, rkey: key, record: written },
					{ action: 'create', collection: COLLECTION.show, rkey: key, record }
				]);

			// applyWrites can't swap single records, so an edit writes them one at a time, the event first: other calendar
			// apps change only the event and this app's edits change both, so either trips the first swap, before anything
			// is written. A show that changed alone stops the edit with its copy behind the new event, which the
			// performer's dashboard marks for review.
			try {
				await client.putRecord({
					collection: CALENDAR_EVENT,
					rkey: key,
					record: written,
					swapRecord: edit.eventCid
				});
				await client.putRecord({ collection: COLLECTION.show, rkey: key, record, swapRecord: edit.showCid });
			} catch (error) {
				if (xrpcErrorName(error) !== 'InvalidSwap') throw error;
				this.core.logger.info('a show or its event changed on the PDS since HappyView served it', { uri });
				// Changed somewhere HappyView hasn't caught up with yet, so a reload would show the same old version.
				await Promise.all([this.indexed.reindex(did, CALENDAR_EVENT), this.indexed.reindex(did, COLLECTION.show)]);
				throw new UserError(CHANGED, 409);
			}
		});

		const cid = await recordCid(record);

		await Promise.all([
			this.awaitServed(did, async () => (await this.served(uri))?.cid === cid),
			this.indexed.awaitWrite(did, CALENDAR_EVENT, key, eventRef.cid)
		]);

		await this.core.audit.record({
			actor: actor.did,
			actorRole: actorRole(actor),
			action: 'show.save',
			subject: uri,
			subjectKind: 'show',
			summary: `${edit ? 'Updated' : 'Announced'} the show “${input.name}” for ${link.name}`,
			details: { performer, event: eventRef.uri }
		});

		return { uri, cid };
	}

	/**
	 * Deletes one of `performer`'s shows, and its calendar event: the event first, since deleting a record that isn't
	 * there does nothing. So it doesn't matter whether HappyView has the event yet, and a delete that fails partway
	 * leaves the show listed, to delete again.
	 */
	async remove(actor: Viewer, performer: string, rkey: string): Promise<void> {
		const link = await this.ownLink(actor, performer);
		const { did } = actor;
		const uri = `at://${did}/${COLLECTION.show}/${rkey}`;
		const [show, event] = await this.stored(did, rkey);

		if ((show && readShow(show.value))?.performer !== performer) throw new NotFoundError('That show does not exist');
		const name = event && readEvent(event.value)?.name;

		await writeOwn(this.core, did, REAUTH, async (client) => {
			await client.deleteRecord({ collection: CALENDAR_EVENT, rkey });
			await client.deleteRecord({ collection: COLLECTION.show, rkey });
		});

		await Promise.all([
			this.awaitServed(did, async () => (await this.served(uri)) === null),
			this.indexed.awaitWrite(did, CALENDAR_EVENT, rkey, null)
		]);
		await this.core.audit.record({
			actor: actor.did,
			actorRole: actorRole(actor),
			action: 'show.delete',
			subject: uri,
			subjectKind: 'show',
			summary: name ? `Deleted the show “${name}” for ${link.name}` : `Deleted a show for ${link.name}`,
			details: { performer }
		});
	}

	/**
	 * Asks HappyView to re-read every performer's shows from their PDS, in one job per 500 accounts, for any that
	 * Jetstream never brought (while HappyView was down, say). Runs when the app boots.
	 */
	async reindexPerformers(): Promise<void> {
		await reindex(this.directory, this.core.logger, this.flags, COLLECTION.show, await this.performers.people());
	}

	/**
	 * A calendar event's name, or null when HappyView doesn't have the event or can't answer. It keeps only the root's
	 * events and those of DJs with a profile (happyview/dashboard/community.lexicon.calendar.event.ts).
	 */
	async eventName(uri: string): Promise<string | null> {
		if (parsePublicRecordUri(uri)?.collection !== CALENDAR_EVENT) return null;
		const record = (await this.indexed.getRecords([uri])).get(uri);

		return (record && readEvent(record.value)?.name) ?? null;
	}

	/**
	 * `did`'s show with key `rkey` and its calendar event, as HappyView has them. Strict, since a write goes on what
	 * this reads, and a HappyView that's down would look like a show that isn't there.
	 */
	private async stored(did: string, rkey: string) {
		const uris = [COLLECTION.show, CALENDAR_EVENT].map((collection) => `at://${did}/${collection}/${rkey}`);
		const records = await this.indexed.getRecords(uris, { strict: true });

		return uris.map((uri) => records.get(uri) ?? null);
	}

	private async served(uri: string): Promise<DirectoryShow | null> {
		return (await this.directory.query('getShows', { uris: [uri] })).shows[0] ?? null;
	}

	/** Waits for the directory to serve a show write by `did`; when it doesn't in time, HappyView re-reads their shows. */
	private async awaitServed(did: string, served: () => Promise<boolean>): Promise<void> {
		if (await awaitIndexed(served, this.indexWaitMs)) return;
		this.core.logger.warn('the directory has not caught up with a show write yet', { did });
		await reindex(this.directory, this.core.logger, this.flags, COLLECTION.show, [did]);
	}

	/** `performer`'s link, when it's `actor`'s own: only a DJ announces their shows, in their own repo. */
	private async ownLink(actor: Viewer, performer: string): Promise<PerformerLink> {
		const ref = parsePerformerUri(this.core.rootDid, performer);
		const link = await this.performers.link(performer);

		if (ref?.kind !== 'dj' || !link) throw new NotFoundError('That performer does not exist');

		if (ref.did !== actor.did) throw new ForbiddenError('Only the DJ can announce their own shows');

		return link;
	}

	/** The performer a directory show names, or null when it doesn't name one. */
	private performerOf(show: DirectoryShow): string | null {
		return readShow(show.record)?.performer ?? null;
	}

	/** The app's view of a directory show, or null (logged) when it doesn't validate or names no performer the site knows. */
	private toView(show: DirectoryShow, links: Map<string, PerformerLink>): ShowView | null {
		const parts = parsePublicRecordUri(show.uri);
		const record = readShow(show.record);
		const performer = record && links.get(record.performer);
		const event = showEvent(show.event);

		if (parts?.collection !== COLLECTION.show || !record || !performer || !event) {
			this.core.logger.warn('skipping an invalid show from the directory', { uri: show.uri });

			return null;
		}

		const view: ShowView = { uri: show.uri, cid: show.cid, did: parts.did, rkey: parts.rkey, record, event, performer };

		if (show.distanceM !== undefined) view.distanceKm = show.distanceM / 1000;

		return view;
	}
}
