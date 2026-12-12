import { z } from 'zod';
import { writerLangs } from '#lib/locale.ts';
import { COLLECTION, SPACE_TYPE } from '#lib/nsid.ts';
import type { BookingDetails, BookingDetailsView, PerformerTeam, Viewer } from '#lib/types.ts';
import { memberSpacePolicy } from '../atproto/repo-client';
import { validateRecord } from '../atproto/lexicons';
import { spaceUri } from '../atproto/spaces';
import { type Core, ForbiddenError, UserError } from '../core';
import { detailsText, editedLangs } from '../langs';
import { staffReads } from '../staff-reads';
import type { PerformerService } from './performer-registry';
import { ensureRootSpace } from './space-members';

/** The booking details record's one key in its space. */
export const DETAILS_KEY = 'self';

/** A performer's booking details space as the root starts it: under its performer space's key, with only the root in it (ADR 0011). */
export const bookingDetailsSpace = (skey: string) => ({
	spaceType: SPACE_TYPE.bookingDetails,
	skey,
	policy: memberSpacePolicy(),
	members: [],
	access: { read: true, write: false }
});

const feeAmount = z.object({
	tier: z.string(),
	label: z.string().optional(),
	currency: z.string(),
	minAmount: z.number().int().optional(),
	maxAmount: z.number().int().optional()
});

/** The booking details record (`computer.localnetwork.performer.details`), as the app reads it once it validated. */
const detailsRecord = z.object({
	details: z.object({
		bookingEmail: z.string().optional(),
		bookingPhone: z.string().optional(),
		rateNotes: z.string().optional(),
		techRider: z.string().optional(),
		hospitality: z.string().optional(),
		fees: z.array(feeAmount).optional()
	}),
	langs: z.array(z.string()).optional(),
	updatedAt: z.string()
});

/**
 * A performer's private booking details: how to reach them, and what each public fee level costs. They sit in the
 * performer's booking details space (ADR 0011), under the root, keyed like its performer space, with the root as its
 * only member and writer, so nobody reads them from another client. The site shows them to the people who hold
 * bookings.answer, checking on every read, and to staff, recording each staff read in the audit log, where the
 * performer's people see it as a receipt. Anyone else gets nothing.
 */
export class BookingDetailsService {
	constructor(
		private readonly core: Core,
		private readonly performers: Pick<PerformerService, 'holders'>
	) {}

	/** The performer's booking details for `actor`, or null when they may not read them. */
	async read(actor: Viewer, team: PerformerTeam): Promise<BookingDetailsView | null> {
		const answers = await this.answers(actor, team);

		if (!answers && !actor.isStaff) return null;
		const stored = team.key ? await this.stored(team.key) : null;
		const { details, updatedAt } = stored ?? { details: {}, updatedAt: null };

		if (!answers) {
			await this.core.audit.record({
				actor: actor.did,
				actorRole: actor.isAdmin ? 'admin' : 'moderator',
				action: 'performer.detailsRead',
				subject: team.uri,
				subjectKind: 'performer',
				summary: `Read ${team.name}'s booking details`,
				via: 'web'
			});
			this.core.logger.info('staff read booking details', { performer: team.uri, staff: actor.did });
		}

		return {
			details,
			updatedAt,
			editable: answers,
			receipts: await staffReads(this.core, 'performer.detailsRead', team.uri)
		};
	}

	/**
	 * Replaces the performer's booking details, for someone who answers its bookings now: staff read them but never
	 * change them. Starts the booking details space the first time.
	 */
	async save(actor: Viewer, team: PerformerTeam, details: BookingDetails): Promise<void> {
		if (!(await this.answers(actor, team)))
			throw new ForbiddenError('Only the people who answer its bookings can change these');

		if (!team.key) throw new UserError('Set up your DJ page first');

		const before = await this.stored(team.key);

		const record = validateRecord(COLLECTION.performerDetails, {
			details,
			...editedLangs(
				detailsText(details),
				before && { text: detailsText(before.details), langs: before.langs },
				writerLangs()
			),
			updatedAt: new Date().toISOString()
		});

		const space = await ensureRootSpace(this.core, bookingDetailsSpace(team.key));

		const root = await this.core.root();

		await root.putSpaceRecord({
			space,
			collection: COLLECTION.performerDetails,
			rkey: DETAILS_KEY,
			record
		});

		await this.core.audit.record({
			actor: actor.did,
			actorRole: 'member',
			action: 'performer.detailsSave',
			subject: team.uri,
			subjectKind: 'performer',
			summary: `Saved ${team.name}'s booking details`,
			via: 'web'
		});
	}

	/** Whether `actor` answers the performer's bookings now, hidden or not, as the root's repo has its people. */
	private async answers(actor: Viewer, team: PerformerTeam): Promise<boolean> {
		return (await this.performers.holders(team.ref, 'bookings.answer', { hidden: true })).includes(actor.did);
	}

	/** What's on file under the performer space's key `skey`, read as the root: null before anyone saved any. */
	private async stored(skey: string): Promise<z.infer<typeof detailsRecord> | null> {
		const root = await this.core.root();
		const space = spaceUri(root.did, SPACE_TYPE.bookingDetails, skey);

		if (!(await root.getSpace(space))) return null;

		const stored = await root.getSpaceRecord({
			space,
			repo: root.did,
			collection: COLLECTION.performerDetails,
			rkey: DETAILS_KEY
		});

		if (!stored) return null;

		return detailsRecord.parse(validateRecord(COLLECTION.performerDetails, stored.value));
	}
}
