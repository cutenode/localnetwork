import { XRPCError } from '@atproto/api';
import { TID } from '@atproto/common-web';
import { sql } from 'kysely';
import { bookingActions, bookingGroup, type BookingRole } from '#lib/bookings.page-only.ts';
import { writerLangs } from '#lib/locale.ts';
import { COLLECTION, SPACE_TYPE } from '#lib/nsid.ts';
import { BOOKING_STATUSES, isOneOf, labelFor } from '#lib/taxonomy/options.ts';
import type {
	BookingEventView,
	BookingListThread,
	BookingShowLinks,
	BookingThreadView,
	ShowDetails,
	ThreadProjects,
	Viewer
} from '#lib/types.ts';
import { RecordValidationError, validateRecord } from '../atproto/lexicons';
import { type JsonRecord, memberSpacePolicy, type RecordRef } from '../atproto/repo-client';
import {
	writtenAs,
	bookingSpace,
	currentSpaceUri,
	parsePublicRecordUri,
	parseSpaceRecordUri,
	parseSpaceUri,
	plannerSpace,
	spaceRecordUri
} from '../atproto/spaces';
import { type Core, ForbiddenError, NotFoundError, UserError } from '../core';
import { nowIso, parseJson } from '../db';
import type { BookingThreadRow } from '../db/schema';
import { unlessOffline } from '../happyview/offline';
import { isFresh } from '../notifications/notifier';
import type { BookingPerformers } from './booking-performers';
import type { ProfileService } from './profiles';
import { spaceWriter } from './own-repo';
import { actorRole } from './requests';

/** What someone without the promoter sections is told when they try to send an inquiry. */
const INQUIRY_REFUSAL = 'Only promoters send inquiries. Turn on I put on shows in your profile first.';

type EventKind = 'inquiry' | 'message' | 'status';

const KIND_BY_COLLECTION = new Map<string, EventKind>([
	[COLLECTION.bookingInquiry, 'inquiry'],
	[COLLECTION.bookingMessage, 'message'],
	[COLLECTION.bookingStatus, 'status']
]);

/**
 * Every field the booking inquiry, message, and status lexicons define. Each
 * record carries its own collection's subset.
 */
export type BookingRecord = {
	project?: string;
	show?: ShowDetails;
	message?: string;
	text?: string;
	status?: string;
	note?: string;
	promoter?: string;
	plannerShow?: string;
	announcedShow?: string;
	/** The languages of what its writer wrote in it: the message, text or note. */
	langs?: string[];
	onBehalfOf?: string;
	createdAt: string;
};

/**
 * When a record dated `createdAt` counts as written. Whoever writes a record picks its date, so a date that hasn't come
 * yet counts as now, and can't keep a thread at the top of everyone's list or leave it waiting on a reply it has.
 */
function seenAt(createdAt: string): string {
	const now = nowIso();

	return createdAt < now ? createdAt : now;
}

/** A thread's last activity once a record dated `createdAt` joins it. */
function activityAfter(lastActivityAt: string, createdAt: string): string {
	const at = seenAt(createdAt);

	return at > lastActivityAt ? at : lastActivityAt;
}

/** What a status record read from a repo says opened its thread, or null when it doesn't fit its lexicon. */
function readStatus(value: JsonRecord): Pick<BookingRecord, 'project' | 'promoter'> | null {
	try {
		// SAFETY: validateRecord checked `value` against the booking status lexicon, whose `project` is an at-uri string
		// and `promoter` a DID string, both optional.
		return validateRecord(COLLECTION.bookingStatus, value) as Pick<BookingRecord, 'project' | 'promoter'>;
	} catch (error) {
		if (error instanceof RecordValidationError) return null;
		throw error;
	}
}

const OPENED_PROJECT = sql<string>`json_extract(record, '$.project')`;

const OPENED_BY = sql<string | null>`json_extract(record, '$.promoter')`;

/**
 * The project and promoter each thread's opening record names, or only threads it names `project` for. The root writes
 * that record into its own repo in the space, so unlike the promoter's inquiry, nobody else can rewrite it. Threads
 * opened before it named the project have none, and those opened before it named the promoter have no promoter.
 */
export const openedProjects = (core: Pick<Core, 'db' | 'rootDid'>, project?: string) =>
	core.db
		.selectFrom('bookingEvent')
		.select(['spaceUri', OPENED_PROJECT.as('project'), OPENED_BY.as('promoter')])
		.where('authorDid', '=', core.rootDid)
		.where('kind', '=', 'status')
		.where(OPENED_PROJECT, project ? '=' : 'is not', project ?? null);

const AUDITED_PROJECT = sql<string>`json_extract(details, '$.project')`;

/**
 * The project each thread's `booking.create` audit entry names, for `project` or `spaces` only when given. The server
 * writes that entry when the thread opens, and a lost one is rebuilt only from the root's chained copy, never from the
 * promoter's own (AuditLog.onSyncedCopy), so it vouches for threads opened before the opening record named a project.
 */
export async function auditedProjects(
	core: Pick<Core, 'db'>,
	{ project, spaces }: { project?: string; spaces?: string[] }
): Promise<{ spaceUri: string; project: string }[]> {
	let query = core.db
		.selectFrom('auditEntry')
		.select(['subject as spaceUri', AUDITED_PROJECT.as('project')])
		.where('action', '=', 'booking.create')
		.where('outcome', '=', 'success')
		.where('subject', 'is not', null)
		.where(AUDITED_PROJECT, project ? '=' : 'is not', project ?? null)
		.$narrowType<{ spaceUri: string }>();

	if (spaces) query = query.where('subject', 'in', spaces.flatMap(writtenAs));

	return (await query.execute()).map((row) => ({ ...row, spaceUri: currentSpaceUri(row.spaceUri) }));
}

/** The key of `promoter`'s planner show `uri` names, or null for anything else, since the promoter writes the inquiry. */
function plannerShowKey(promoter: string, uri: string | undefined): string | null {
	const rkey = uri && parseSpaceRecordUri(uri)?.rkey;

	return rkey && uri === spaceRecordUri(plannerSpace(promoter), promoter, COLLECTION.plannerShow, rkey) ? rkey : null;
}

/** Who wrote the public show `uri` names, and its key, or null when it names no show. */
function announcedShow(uri: string | undefined): BookingShowLinks['announcedShow'] {
	const parts = uri ? parsePublicRecordUri(uri) : null;

	return parts?.collection === COLLECTION.show ? { did: parts.did, rkey: parts.rkey } : null;
}

/**
 * Booking threads. Each thread is its own space under the root authority
 * whose member list is the promoter plus whoever answers for the performer
 * (an act's managers, or a listed DJ); each party writes messages into their
 * own repo in that space.
 */
export class BookingService {
	constructor(
		private readonly core: Core,
		private readonly performers: BookingPerformers,
		private readonly profiles: Pick<ProfileService, 'requireSection'>
	) {}

	/**
	 * Opens a thread with the act or listed DJ `projectUri` names (BookingPerformers.forInquiry). `plannerShow` is the
	 * key of the actor's planner show it starts from, which the caller has read back from their planner: the inquiry
	 * names it only under the actor's own planner space. Only a promoter (their profile has the promoter sections on)
	 * sends one, whether or not they hold a party's bookings.send: the thread's promoter is always the person.
	 */
	async start(input: {
		actor: Viewer;
		projectUri: string;
		show: ShowDetails;
		message: string;
		plannerShow?: string;
	}): Promise<string> {
		const { actor } = input;
		await this.profiles.requireSection(actor.did, 'promoter', INQUIRY_REFUSAL);
		const performer = await this.performers.forInquiry(input.projectUri, actor.did);
		const message = input.message.trim();

		if (!message) throw new UserError('Write a message');

		// The inquiry is checked before anything is written, so one that doesn't fit its record opens no thread.
		const now = nowIso();
		const { client, onBehalf } = await spaceWriter(this.core, actor);

		const draft: BookingRecord = {
			project: performer.uri,
			show: JSON.parse(JSON.stringify(input.show)),
			message,
			langs: writerLangs(),
			createdAt: nowIso()
		};

		if (input.plannerShow)
			draft.plannerShow = spaceRecordUri(plannerSpace(actor.did), actor.did, COLLECTION.plannerShow, input.plannerShow);

		if (onBehalf) draft.onBehalfOf = actor.did;
		const inquiry = validateRecord(COLLECTION.bookingInquiry, draft);

		const root = await this.core.root();
		const skey = TID.nextStr();
		const space = bookingSpace(this.core.rootDid, skey);

		try {
			await root.createSpace({
				spaceType: SPACE_TYPE.booking,
				skey,
				policy: memberSpacePolicy()
			});
		} catch (error) {
			if (error instanceof XRPCError) throw this.unsent(error);
			throw error;
		}

		const participants: { did: string; role: BookingRole }[] = [
			{ did: actor.did, role: 'promoter' },
			...performer.answerers
		];

		let ref: RecordRef;

		try {
			for (const participant of participants) {
				await root.putMember({ space, did: participant.did, read: true, write: true });
			}

			await this.core.db.transaction().execute(async (trx) => {
				await trx
					.insertInto('bookingThread')
					.values({
						spaceUri: space,
						skey,
						projectUri: performer.uri,
						promoterDid: actor.did,
						status: 'open',
						title: input.show.title,
						showDate: input.show.date ?? null,
						createdAt: now,
						updatedAt: now,
						lastActivityAt: now
					})
					.execute();
				await trx
					.insertInto('bookingParticipant')
					.values(participants.map((p) => ({ spaceUri: space, ...p })))
					.execute();
			});

			const opened = validateRecord(COLLECTION.bookingStatus, {
				status: 'open',
				note: 'Thread opened',
				project: performer.uri,
				promoter: actor.did,
				createdAt: now
			});

			const openedRef = await root.createSpaceRecord({ space, collection: COLLECTION.bookingStatus, record: opened });
			await this.indexEvent({
				space,
				uri: openedRef.uri,
				repoDid: root.did,
				collection: COLLECTION.bookingStatus,
				value: opened
			});

			ref = await client.createSpaceRecord({ space, collection: COLLECTION.bookingInquiry, record: inquiry });
		} catch (error) {
			// The inquiry is what makes it a thread: without it, nobody should see one. Past it, a failure leaves a real
			// thread, which a sync would index anyway.
			await this.forget(space);
			await root.deleteSpace(space).catch((cause: unknown) => {
				this.core.logger.warn('could not delete the space of a booking that failed to start', { err: cause, space });
			});

			if (error instanceof XRPCError) throw this.unsent(error);
			throw error;
		}

		await this.indexEvent({
			space,
			uri: ref.uri,
			repoDid: client.did,
			collection: COLLECTION.bookingInquiry,
			value: inquiry
		});
		await this.core.watchSpace?.(space);

		await this.core.audit.record(
			{
				actor: actor.did,
				actorRole: actorRole(actor),
				action: 'booking.create',
				subject: space,
				subjectKind: 'booking',
				summary: `Sent a booking inquiry to ${performer.name}`,
				details: { project: performer.uri, inquiry: ref.uri, showDate: input.show.date, onBehalf }
			},
			{ actorClient: onBehalf ? null : client }
		);

		return space;
	}

	/**
	 * A PDS that refused or never answered a write while a booking started, as a message the inquiry form shows above
	 * what the promoter wrote, so they can send it again. Any other error is a bug, so callers rethrow it as it is.
	 */
	private unsent(error: XRPCError): UserError {
		this.core.logger.warn('could not start a booking thread', { err: error });

		return new UserError("Couldn't send your inquiry. Try again in a minute.", 503);
	}

	private async requireParticipant(actor: Viewer, space: string): Promise<BookingThreadRow & { role: BookingRole }> {
		const thread = await this.core.db
			.selectFrom('bookingThread')
			.selectAll()
			.where('spaceUri', '=', space)
			.executeTakeFirst();

		if (!thread) throw new NotFoundError('Booking thread not found');

		const participant = await this.core.db
			.selectFrom('bookingParticipant')
			.select('role')
			.where('spaceUri', '=', space)
			.where('did', '=', actor.did)
			.executeTakeFirst();

		if (!participant) throw new ForbiddenError('You are not part of this booking thread');

		return { ...thread, role: participant.role };
	}

	/** Whether anyone on the side being booked has written in the thread yet. */
	private async answered(space: string): Promise<boolean> {
		const reply = await this.core.db
			.selectFrom('bookingEvent')
			.innerJoin('bookingParticipant', (join) =>
				join
					.onRef('bookingParticipant.spaceUri', '=', 'bookingEvent.spaceUri')
					.onRef('bookingParticipant.did', '=', 'bookingEvent.authorDid')
			)
			.select('bookingEvent.uri')
			.where('bookingEvent.spaceUri', '=', space)
			.where('bookingEvent.kind', '!=', 'unapplied')
			.where('bookingParticipant.role', '!=', 'promoter')
			.executeTakeFirst();

		return reply !== undefined;
	}

	async message(input: { actor: Viewer; space: string; text: string }): Promise<void> {
		const text = input.text.trim();

		if (!text) throw new UserError('Write a message');
		await this.requireParticipant(input.actor, input.space);
		const { client, onBehalf } = await spaceWriter(this.core, input.actor);

		const draft: BookingRecord = { text, langs: writerLangs(), createdAt: nowIso() };

		if (onBehalf) draft.onBehalfOf = input.actor.did;
		const record = validateRecord(COLLECTION.bookingMessage, draft);

		const ref = await client.createSpaceRecord({ space: input.space, collection: COLLECTION.bookingMessage, record });
		await this.indexEvent({
			space: input.space,
			uri: ref.uri,
			repoDid: client.did,
			collection: COLLECTION.bookingMessage,
			value: record
		});
		await this.core.audit.record(
			{
				actor: input.actor.did,
				actorRole: actorRole(input.actor),
				action: 'booking.message',
				subject: input.space,
				subjectKind: 'booking',
				summary: 'Sent a booking message',
				details: { message: ref.uri, length: text.length, onBehalf }
			},
			{ actorClient: onBehalf ? null : client }
		);
	}

	async setStatus(input: { actor: Viewer; space: string; status: string; note?: string }): Promise<void> {
		if (!isOneOf(BOOKING_STATUSES, input.status)) throw new UserError('Unknown status');
		const thread = await this.requireParticipant(input.actor, input.space);
		const allowed = bookingActions(thread.role, thread.status, await this.answered(input.space));

		// Each side has its own moves (bookingActions); anything else, including the status it already has, is refused.
		if (!allowed.some((action) => action.status === input.status)) throw await this.refusal(input, thread);
		const { client, onBehalf } = await spaceWriter(this.core, input.actor);

		const draft: BookingRecord = { status: input.status, createdAt: nowIso() };
		const note = input.note?.trim();

		if (note) Object.assign(draft, { note, langs: writerLangs() });

		if (onBehalf) draft.onBehalfOf = input.actor.did;
		const record = validateRecord(COLLECTION.bookingStatus, draft);

		const ref = await client.createSpaceRecord({ space: input.space, collection: COLLECTION.bookingStatus, record });
		await this.indexEvent({
			space: input.space,
			uri: ref.uri,
			repoDid: client.did,
			collection: COLLECTION.bookingStatus,
			value: record
		});

		// The other side can move the thread between the check above and this write, and then this one didn't count.
		const indexed = await this.core.db
			.selectFrom('bookingEvent')
			.select('kind')
			.where('uri', '=', ref.uri)
			.executeTakeFirstOrThrow();

		if (indexed.kind === 'unapplied')
			throw await this.refusal(input, await this.requireParticipant(input.actor, input.space));

		await this.core.audit.record(
			{
				actor: input.actor.did,
				actorRole: actorRole(input.actor),
				action: 'booking.status',
				subject: input.space,
				subjectKind: 'booking',
				summary: `Marked a booking ${input.status}`,
				changes: [{ field: 'status', before: thread.status, after: input.status }],
				details: { status: ref.uri, onBehalf }
			},
			{ actorClient: onBehalf ? null : client }
		);
	}

	/**
	 * Notes in the booking `skey` that `actor`, on the performer's side, announced it as the public show `show`. The root
	 * writes it into the booking space, so the link stays private, and as a status record that keeps the thread
	 * confirmed: the thread only trusts the root's records for it, and they never move its status or show in it. The show
	 * is in the repo of whoever announced it.
	 */
	async announced(input: { actor: Viewer; skey: string; projectUri: string; show: string }): Promise<void> {
		const space = await this.bySkey(input.skey);

		if (!space) throw new NotFoundError('Booking thread not found');
		const thread = await this.requireParticipant(input.actor, space);
		const shown = parsePublicRecordUri(input.show);

		if (
			thread.role === 'promoter' ||
			thread.status !== 'confirmed' ||
			thread.projectUri !== input.projectUri ||
			shown?.did !== input.actor.did ||
			shown.collection !== COLLECTION.show
		)
			throw new ForbiddenError("That show wasn't announced from this booking");

		const record = validateRecord(COLLECTION.bookingStatus, {
			status: 'confirmed',
			announcedShow: input.show,
			createdAt: nowIso()
		});

		const root = await this.core.root();
		const ref = await root.createSpaceRecord({ space, collection: COLLECTION.bookingStatus, record });
		await this.indexEvent({
			space,
			uri: ref.uri,
			repoDid: root.did,
			collection: COLLECTION.bookingStatus,
			value: record
		});
	}

	/** Logs a status change `thread` doesn't allow, and returns the error that tells whoever tried. */
	private async refusal(
		input: { actor: Viewer; space: string; status: string },
		thread: BookingThreadRow & { role: BookingRole }
	): Promise<UserError> {
		const [from, to] = [thread.status, input.status].map((status) => labelFor(BOOKING_STATUSES, status).toLowerCase());

		const message =
			from === to ? `This booking is already ${to}` : `You can't mark this booking ${to} while it's ${from}`;

		await this.core.audit.record({
			actor: input.actor.did,
			actorRole: actorRole(input.actor),
			action: 'booking.status',
			subject: input.space,
			subjectKind: 'booking',
			summary: `Denied: ${message}`,
			outcome: 'denied',
			reason: message,
			details: { role: thread.role, from: thread.status, to: input.status }
		});

		return new UserError(message, 409);
	}

	/** Restores the participant list from the space's member list (after a fresh sync). */
	private async ensureParticipants(space: string): Promise<Set<string>> {
		const rows = await this.core.db
			.selectFrom('bookingParticipant')
			.select('did')
			.where('spaceUri', '=', space)
			.execute();

		if (rows.length > 0) return new Set(rows.map((row) => row.did));

		try {
			const members = await (await this.core.root()).listMembers(space);

			return new Set(members.map((member) => member.did));
		} catch {
			return new Set();
		}
	}

	/**
	 * What the root's record opening the thread in `space` names, from the index, or else from the root's own repo,
	 * since a sync can read an inquiry before it. Undefined for a thread with no opening record, or none that can be
	 * read right now.
	 */
	private async openingRecord(space: string): Promise<{ project: string; promoter: string | null } | undefined> {
		const indexed = await openedProjects(this.core).where('spaceUri', '=', space).executeTakeFirst();

		if (indexed) return indexed;
		const root = await this.core.root();
		let cursor: string | undefined;

		try {
			do {
				const page = await root.listSpaceRecords({
					space,
					repo: root.did,
					collection: COLLECTION.bookingStatus,
					cursor
				});

				const opening = page.records.map((record) => readStatus(record.value)).find((status) => status?.project);

				if (opening?.project) return { project: opening.project, promoter: opening.promoter ?? null };
				cursor = page.cursor;
			} while (cursor);
		} catch (error) {
			this.core.logger.warn("could not read a booking thread's opening record", { err: error, space });
		}

		return undefined;
	}

	/** Forgets a thread whose space is gone. Its participants go with it (ON DELETE CASCADE). */
	async forget(space: string): Promise<void> {
		await this.core.db.deleteFrom('bookingEvent').where('spaceUri', '=', space).execute();
		await this.core.db.deleteFrom('bookingThread').where('spaceUri', '=', space).execute();
	}

	/** Indexes a booking record from our own write or from sync, ignoring records by non-participants. */
	async indexEvent(input: {
		space: string;
		uri: string;
		repoDid: string;
		collection: string;
		value: BookingRecord;
	}): Promise<void> {
		const kind = KIND_BY_COLLECTION.get(input.collection);
		const ref = parseSpaceUri(input.space);

		if (!kind || !ref || !parseSpaceRecordUri(input.uri)) return;
		const { value } = input;

		const fromRoot = input.repoDid === this.core.rootDid;
		const author = fromRoot && value.onBehalfOf ? value.onBehalfOf : input.repoDid;
		const participants = await this.ensureParticipants(input.space);

		if (!fromRoot && !participants.has(input.repoDid)) {
			this.core.logger.warn('ignoring booking record from non-participant', {
				space: input.space,
				repo: input.repoDid
			});

			return;
		}

		const createdAt = seenAt(value.createdAt);
		const { db } = this.core;

		let thread = await db
			.selectFrom('bookingThread')
			.selectAll()
			.where('spaceUri', '=', input.space)
			.executeTakeFirst();

		if (!thread && kind === 'inquiry' && value.project) {
			// The promoter can rewrite their inquiry, so the root's opening record names the project, and who the promoter
			// is, over whichever inquiry a sync reads first.
			const opened = await this.openingRecord(input.space);
			const projectUri = opened?.project ?? value.project;
			const performer = await this.performers.get(projectUri);

			// Threads opened before the record named the promoter go by who sent it: nobody can send an inquiry to their
			// own project (start), so one from the act's side never opens a thread.
			const promoter = opened?.promoter
				? opened.promoter === author
				: !performer?.answerers.some((answerer) => answerer.did === author);

			if (!promoter) {
				this.core.logger.warn("not opening a booking thread from an inquiry its promoter didn't send", {
					space: input.space,
					repo: input.repoDid
				});
			} else {
				await db
					.insertInto('bookingThread')
					.values({
						spaceUri: input.space,
						skey: ref.skey,
						projectUri,
						promoterDid: author,
						status: 'open',
						title: value.show?.title ?? null,
						showDate: value.show?.date ?? null,
						createdAt,
						updatedAt: createdAt,
						lastActivityAt: createdAt
					})
					.onConflict((oc) => oc.doNothing())
					.execute();

				const members = [
					{ did: author, role: 'promoter' as const },
					...(performer?.answerers ?? []).filter((answerer) => participants.has(answerer.did))
				];

				await db
					.insertInto('bookingParticipant')
					.values(members.map((m) => ({ spaceUri: input.space, ...m })))
					.onConflict((oc) => oc.doNothing())
					.execute();
				thread = await db
					.selectFrom('bookingThread')
					.selectAll()
					.where('spaceUri', '=', input.space)
					.executeTakeFirst();
			}
		}

		// A status from either side waits here until applyStatuses finds the thread's rules allow it. The root's own status
		// records only open threads, and one that names no status moves nothing.
		const isMove = kind === 'status' && !!value.status && author !== this.core.rootDid;

		await db
			.insertInto('bookingEvent')
			.values({
				uri: input.uri,
				spaceUri: input.space,
				authorDid: author,
				kind: isMove ? 'unapplied' : kind,
				record: JSON.stringify(input.value),
				createdAt
			})
			// A status record stands as first read, so rewriting one later can't change what it did.
			.onConflict((oc) =>
				kind === 'status'
					? oc.column('uri').doNothing()
					: oc.column('uri').doUpdateSet({ record: JSON.stringify(input.value) })
			)
			.execute();

		if (!thread) return;

		if (!isMove) {
			const update: Partial<BookingThreadRow> = {
				lastActivityAt: activityAfter(thread.lastActivityAt, createdAt),
				updatedAt: nowIso()
			};

			// The root's own records: the one opening the thread, which the inquiry right after it tells people about, and
			// those noting the show announced from it, which the thread page shows by its details.
			const own = kind === 'status' && author === this.core.rootDid;

			// Whatever project the inquiry named, the root's opening record decides it.
			if (own && value.project) update.projectUri = value.project;
			await db.updateTable('bookingThread').set(update).where('spaceUri', '=', input.space).execute();

			if (!own) await this.notifyParticipants({ kind, uri: input.uri, author, thread, value });
		}

		await this.applyStatuses(input.space);
	}

	/**
	 * Moves a thread through the status records its rules allow, oldest first. Any record can unlock one that got here
	 * before it: a sync reads repos in no particular order, so a confirmation can arrive ahead of the reply that allows it.
	 * The rest wait, and a record that never fits changes nothing and tells nobody. Nothing here goes by a record's date
	 * except which of two waiting records goes first, since its author picks that date (docs/adr/0008).
	 */
	private async applyStatuses(space: string): Promise<void> {
		const { db } = this.core;

		const waiting = await db
			.selectFrom('bookingEvent')
			.selectAll()
			.where('spaceUri', '=', space)
			.where('kind', '=', 'unapplied')
			.orderBy('createdAt')
			.orderBy('uri')
			.execute();

		if (waiting.length === 0) return;

		const participants = await db
			.selectFrom('bookingParticipant')
			.select(['did', 'role'])
			.where('spaceUri', '=', space)
			.execute();

		const roles = new Map(participants.map((participant) => [participant.did, participant.role]));
		const answered = await this.answered(space);

		const moves = waiting.map((event) => ({
			...event,
			value: parseJson<BookingRecord>(event.record, { createdAt: event.createdAt })
		}));

		const thread = await db
			.selectFrom('bookingThread')
			.selectAll()
			.where('spaceUri', '=', space)
			.executeTakeFirstOrThrow();

		let { status: from, lastActivityAt } = thread;

		// Statuses only ever move forward, and each record applies once, so this ends.
		for (;;) {
			const move = moves.find(({ authorDid, value }) => {
				const role = roles.get(authorDid);

				return role && bookingActions(role, from, answered).some((action) => action.status === value.status);
			});

			if (!move?.value.status) {
				if (moves.length > 0)
					this.core.logger.warn('booking status records the thread does not allow', { space, moves: moves.length });

				return;
			}

			const { status } = move.value;
			const activity = activityAfter(lastActivityAt, move.createdAt);

			const applied = await db.transaction().execute(async (trx) => {
				const { numUpdatedRows } = await trx
					.updateTable('bookingThread')
					.set({ status, lastActivityAt: activity, updatedAt: nowIso() })
					.where('spaceUri', '=', space)
					.where('status', '=', from)
					.executeTakeFirstOrThrow();

				if (numUpdatedRows === 0n) return false;
				await trx.updateTable('bookingEvent').set({ kind: 'status' }).where('uri', '=', move.uri).execute();

				return true;
			});

			// Another write moved the thread first, and it applies what's left.
			if (!applied) return;
			await this.notifyParticipants({
				kind: 'status',
				uri: move.uri,
				author: move.authorDid,
				thread,
				value: move.value
			});
			from = status;
			lastActivityAt = activity;
			moves.splice(moves.indexOf(move), 1);
		}
	}

	/**
	 * Tells the thread's other participants about a record in it, once each, however often it's indexed. A failure is
	 * only logged: the write or sync that indexed the record stands, and the thread page shows it either way.
	 */
	private async notifyParticipants(input: {
		kind: EventKind;
		uri: string;
		author: string;
		thread: BookingThreadRow;
		value: BookingRecord;
	}): Promise<void> {
		const { kind, author, thread, value } = input;
		const at = seenAt(value.createdAt);

		// An old record is one a sync replays, so it saves the directory lookup below.
		if (!isFresh(at)) return;

		try {
			const participants = await this.core.db
				.selectFrom('bookingParticipant')
				.select('did')
				.where('spaceUri', '=', thread.spaceUri)
				.where('did', '!=', author)
				.execute();

			if (participants.length === 0) return;
			const performer = await this.performers.get(thread.projectUri).catch(() => null);

			// The act speaks as itself: which of its people wrote stays out (docs/adr/0004).
			const data = {
				skey: thread.skey,
				title: thread.title,
				projectName: performer?.name ?? null,
				from: author === thread.promoterDid ? ('promoter' as const) : ('act' as const)
			};

			const notice = {
				to: participants.map((participant) => participant.did),
				key: input.uri,
				subject: thread.spaceUri,
				href: `/dashboard/bookings/${thread.skey}`,
				at
			};

			if (kind === 'status') {
				if (value.status)
					await this.core.notify({ ...notice, kind: 'booking.status', data: { ...data, status: value.status } });
			} else {
				await this.core.notify({ ...notice, kind: kind === 'inquiry' ? 'booking.inquiry' : 'booking.message', data });
			}
		} catch (error) {
			this.core.logger.warn('could not notify a booking thread', {
				err: error,
				space: thread.spaceUri,
				uri: input.uri
			});
		}
	}

	private rowsFor(did: string): Promise<BookingThreadRow[]> {
		return this.core.db
			.selectFrom('bookingThread')
			.innerJoin('bookingParticipant', 'bookingParticipant.spaceUri', 'bookingThread.spaceUri')
			.selectAll('bookingThread')
			.where('bookingParticipant.did', '=', did)
			.orderBy('bookingThread.lastActivityAt', 'desc')
			.execute();
	}

	async threadsFor(did: string): Promise<BookingThreadView[]> {
		return this.toViews(await this.rowsFor(did));
	}

	/**
	 * `did`'s threads from the site's index, so a list can render at once: `project` is null on each until `projects`
	 * answers with them by space, or with null if the directory is offline. `acts` says how many there'll be.
	 */
	async listFor(did: string): Promise<{
		threads: BookingListThread[];
		acts: number;
		projects: Promise<ThreadProjects | null>;
	}> {
		const rows = await this.rowsFor(did);
		const threads = await this.indexViews(rows);
		const confirmed = await this.everConfirmed(rows);

		return {
			threads: threads.map((thread) => ({
				...thread,
				withdrawn: thread.status === 'cancelled' && !confirmed.has(thread.space)
			})),
			acts: new Set(rows.map((row) => row.projectUri)).size,
			projects: this.projectsOf(rows)
		};
	}

	/**
	 * Which cancelled threads were confirmed at some point. Only a confirmed booking can be cancelled (bookingActions),
	 * so one that wasn't is an inquiry someone withdrew.
	 */
	private async everConfirmed(rows: BookingThreadRow[]): Promise<Set<string>> {
		const cancelled = rows.flatMap((row) => (row.status === 'cancelled' ? [row.spaceUri] : []));

		if (cancelled.length === 0) return new Set();

		const events = await this.core.db
			.selectFrom('bookingEvent')
			.select('spaceUri')
			.where('spaceUri', 'in', cancelled)
			.where('kind', '=', 'status')
			.where(sql<string>`json_extract(record, '$.status')`, '=', 'confirmed')
			.execute();

		return new Set(events.map((event) => event.spaceUri));
	}

	/** How many of `did`'s threads wait on them. It reads only the site's index, so it answers without the directory. */
	async waitingOn(did: string): Promise<number> {
		const rows = await this.core.db
			.selectFrom('bookingThread')
			.innerJoin('bookingParticipant', 'bookingParticipant.spaceUri', 'bookingThread.spaceUri')
			.selectAll('bookingThread')
			.where('bookingParticipant.did', '=', did)
			.execute();

		if (rows.length === 0) return 0;
		const { participants, lastAuthors } = await this.parties(rows);

		return rows.filter(
			({ spaceUri, status }) =>
				bookingGroup(
					{ status, lastAuthor: lastAuthors.get(spaceUri) ?? null, participants: participants.get(spaceUri) ?? [] },
					did
				) === 'reply'
		).length;
	}

	async thread(
		viewer: Viewer,
		space: string
	): Promise<{ thread: BookingThreadView; events: BookingEventView[]; links: BookingShowLinks }> {
		const { thread, events, links, project } = await this.openThread(viewer, space);

		return { thread: { ...thread, project: await project }, events, links };
	}

	/**
	 * The thread, its events and the shows it links to from the site's index, so the page can render at once:
	 * `thread.project` stays null, and `project` answers with it, or with null if the directory is offline.
	 */
	async openThread(
		viewer: Viewer,
		space: string
	): Promise<{
		thread: BookingThreadView;
		events: BookingEventView[];
		links: BookingShowLinks;
		project: Promise<BookingThreadView['project']>;
	}> {
		const row = await this.requireParticipant(viewer, space);
		const [thread] = await this.indexViews([row]);

		const rows = await this.core.db
			.selectFrom('bookingEvent')
			.selectAll()
			.where('spaceUri', '=', space)
			.where('kind', '!=', 'unapplied')
			.$narrowType<{ kind: BookingEventView['kind'] }>()
			.orderBy('createdAt')
			.execute();

		const events = rows.map((event) => ({ ...event, value: parseJson<Partial<BookingRecord>>(event.record, {}) }));
		const accounts = await this.core.accounts.views(events.map((event) => event.authorDid));

		return {
			thread,
			project: this.projectsOf([row]).then((projects) => projects?.get(space) ?? null),
			events: events
				.filter((event) => event.authorDid !== this.core.rootDid)
				.map(({ uri, kind, authorDid, createdAt, value }) => ({
					uri,
					kind,
					author: accounts.get(authorDid),
					createdAt,
					text: value.text ?? value.message ?? value.note,
					status: value.status,
					show: value.show
				})),
			links: {
				plannerShow:
					viewer.did === row.promoterDid
						? plannerShowKey(
								row.promoterDid,
								events.find((event) => event.kind === 'inquiry' && event.authorDid === row.promoterDid)?.value
									.plannerShow
							)
						: null,
				announcedShow: announcedShow(
					events.findLast((event) => event.authorDid === this.core.rootDid && event.value.announcedShow)?.value
						.announcedShow
				)
			}
		};
	}

	/** Who's in each thread and who wrote in it last, keyed by space. */
	private async parties(rows: BookingThreadRow[]) {
		const spaces = rows.map((row) => row.spaceUri);

		const members = await this.core.db
			.selectFrom('bookingParticipant')
			.selectAll()
			.where('spaceUri', 'in', spaces)
			.execute();

		// Newest first, so the first one seen for each thread is its last author. The root only opens threads.
		const latest = await this.core.db
			.selectFrom('bookingEvent')
			.select(['spaceUri', 'authorDid'])
			.where('spaceUri', 'in', spaces)
			.where('authorDid', '!=', this.core.rootDid)
			.where('kind', '!=', 'unapplied')
			.orderBy('createdAt', 'desc')
			.execute();

		const lastAuthors = new Map<string, string>();

		for (const event of latest) if (!lastAuthors.has(event.spaceUri)) lastAuthors.set(event.spaceUri, event.authorDid);

		return { members, lastAuthors, participants: Map.groupBy(members, (member) => member.spaceUri) };
	}

	private async toViews(rows: BookingThreadRow[]): Promise<BookingThreadView[]> {
		const threads = await this.indexViews(rows);
		const projects = await this.projectsOf(rows);

		return threads.map((thread) => ({ ...thread, project: projects?.get(thread.space) ?? null }));
	}

	/** Who each thread is with (an act or a listed DJ) as the directory has it, keyed by space, or null while it's down. */
	private async projectsOf(rows: BookingThreadRow[]): Promise<ThreadProjects | null> {
		if (rows.length === 0) return new Map();

		// Who it's with is all the directory adds, so a thread stays readable without it while it's down.
		const performers = await unlessOffline(this.core.logger, () =>
			this.performers.many(rows.map((row) => row.projectUri))
		);

		if (!performers) return null;

		return new Map(
			rows.flatMap((row) => {
				const performer = performers.get(row.projectUri);

				return performer
					? [
							[
								row.spaceUri,
								{ uri: performer.uri, slug: performer.slug, name: performer.name, href: performer.href }
							] as const
						]
					: [];
			})
		);
	}

	/** The threads as the site's index has them, which is everything but the project. */
	private async indexViews(rows: BookingThreadRow[]): Promise<BookingThreadView[]> {
		if (rows.length === 0) return [];
		const { members: participants, lastAuthors } = await this.parties(rows);

		const accounts = await this.core.accounts.views(participants.map((p) => p.did));

		return rows.map((row) => ({
			space: row.spaceUri,
			skey: row.skey,
			status: row.status,
			title: row.title,
			showDate: row.showDate,
			project: null,
			promoter: accounts.get(row.promoterDid),
			participants: participants
				.filter((p) => p.spaceUri === row.spaceUri)
				.map((p) => ({ ...accounts.get(p.did), role: p.role })),
			lastAuthor: lastAuthors.get(row.spaceUri) ?? null,
			lastActivityAt: row.lastActivityAt,
			createdAt: row.createdAt
		}));
	}

	/** The threads `actor` started from their planner show `rkey`, as each one's key by the project it's with. */
	async fromPlannerShow(actor: Viewer, rkey: string): Promise<Record<string, string>> {
		const uri = spaceRecordUri(plannerSpace(actor.did), actor.did, COLLECTION.plannerShow, rkey);

		const rows = await this.core.db
			.selectFrom('bookingThread')
			.innerJoin('bookingEvent', 'bookingEvent.spaceUri', 'bookingThread.spaceUri')
			.select(['bookingThread.projectUri', 'bookingThread.skey'])
			.where('bookingThread.promoterDid', '=', actor.did)
			.where('bookingEvent.authorDid', '=', actor.did)
			.where('bookingEvent.kind', '=', 'inquiry')
			.where(sql<string>`json_extract(record, '$.plannerShow')`, '=', uri)
			.orderBy('bookingThread.createdAt')
			.execute();

		// Oldest first, so a project asked twice links to the newest thread.
		return Object.fromEntries(rows.map((row) => [row.projectUri, row.skey]));
	}

	async bySkey(skey: string): Promise<string | null> {
		const row = await this.core.db
			.selectFrom('bookingThread')
			.select('spaceUri')
			.where('skey', '=', skey)
			.executeTakeFirst();

		return row?.spaceUri ?? null;
	}
}
