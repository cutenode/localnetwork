import { COLLECTION } from '#lib/nsid.ts';
import type { FollowState, ProfileView, Viewer } from '#lib/types.ts';
import { validateRecord } from '../atproto/lexicons';
import { parsePublicRecordUri } from '../atproto/spaces';
import { type Core, NotFoundError, UserError } from '../core';
import { nowIso } from '../db';
import { type HappyViewClient, HappyViewError } from '../happyview/client';
import type { BackfillFlags } from '../happyview/backfills';
import { awaitIndexed, INDEX_WAIT_MS, reindex } from '../happyview/indexed';
import { writeOwn } from './own-repo';
import { actorRole } from './requests';

const REAUTH = 'Sign in again to follow';

/** A party's listing in the root's repo, by its URI, with its name and the space it lists. */
export type FollowedListing = { uri: string; name: string; space: string };

/** What can be followed: a person's profile, or a listed party. */
export type Followable = ProfileView | FollowedListing;

const isProfile = (subject: Followable): subject is ProfileView => 'record' in subject;

const nameOf = (subject: Followable) => (isProfile(subject) ? subject.record.basics.name : subject.name);

/** The audit log's subject for a follow of `subject`: the profile, or the space a listing lists. */
const audited = (subject: Followable) =>
	isProfile(subject)
		? { subject: subject.uri, subjectKind: 'profile' as const }
		: { subject: subject.space, subjectKind: 'space' as const };

/**
 * Following people, and listed parties (performers decision 12: venues aren't followed). A follow is a
 * `computer.localnetwork.follow` record in the follower's own repo, with the profile's or the listing's URI as its
 * subject, so any Atmosphere account can follow, spaces or not. HappyView keeps follows of the profiles it keeps and of
 * the root's listings (happyview/src/lexicons/computer/localnetwork/follow.index.ts), and counts and looks them up.
 */
export class FollowService {
	constructor(
		private readonly core: Core,
		private readonly directory: HappyViewClient,
		private readonly indexWaitMs = INDEX_WAIT_MS,
		/** The app's, for pauseBackfills. */
		private readonly flags?: BackfillFlags
	) {}

	async state(subject: Followable, viewer: string | undefined): Promise<FollowState> {
		const { followers, follows } = await this.status(subject, viewer);

		return { followers, following: follows.length > 0 };
	}

	/** Follows `subject`, unless `actor` already does. Only a listing staff list now can be followed. */
	async follow(actor: Viewer, subject: Followable): Promise<void> {
		if (isProfile(subject) && subject.did === actor.did) throw new UserError("You can't follow yourself");

		if (!isProfile(subject) && !(await this.isListed(subject))) throw new NotFoundError('That page is not listed');

		if ((await this.available(subject, actor.did)).length) return;
		const record = validateRecord(COLLECTION.follow, { subject: subject.uri, createdAt: nowIso() });

		const ref = await writeOwn(this.core, actor.did, REAUTH, (client) =>
			client.createRecord({ collection: COLLECTION.follow, record })
		);

		await this.awaitFollows(subject, actor.did, [ref.uri]);
		await this.core.audit.record({
			actor: actor.did,
			actorRole: actorRole(actor),
			action: 'follow.create',
			...audited(subject),
			summary: `Followed ${nameOf(subject)}`,
			details: { follow: ref.uri }
		});
	}

	/** Deletes every follow `actor` has of `subject`, in one write. */
	async unfollow(actor: Viewer, subject: Followable): Promise<void> {
		const follows = await this.available(subject, actor.did);
		const rkeys = follows.flatMap((uri) => parsePublicRecordUri(uri)?.rkey ?? []);

		if (!rkeys.length) return;
		await writeOwn(this.core, actor.did, REAUTH, (client) =>
			client.applyWrites(rkeys.map((rkey) => ({ action: 'delete', collection: COLLECTION.follow, rkey })))
		);
		await this.awaitFollows(subject, actor.did, []);
		await this.core.audit.record({
			actor: actor.did,
			actorRole: actorRole(actor),
			action: 'follow.delete',
			...audited(subject),
			summary: `Unfollowed ${nameOf(subject)}`,
			details: { follows }
		});
	}

	/** Whether `actor` follows anyone, from one record of theirs the directory kept. */
	async followsAny(actor: string): Promise<boolean> {
		const { records } = await this.directory.query('listRecords', { actor, collection: COLLECTION.follow, limit: 1 });

		return records.length > 0;
	}

	/** Whether `listing` is a party's that staff list now, as the site's index has it. */
	private async isListed(listing: FollowedListing): Promise<boolean> {
		const row = await this.core.db
			.selectFrom('sharedSpace')
			.select(['listed', 'kind'])
			.where('spaceUri', '=', listing.space)
			.executeTakeFirst();

		if (row && row.kind !== 'party')
			this.core.logger.info("refused to follow a listing that isn't a party's", {
				space: listing.space,
				kind: row.kind
			});

		return row?.listed === 1 && row.kind === 'party';
	}

	private status(subject: Followable, actor: string | undefined) {
		return this.directory.query('getFollowStatus', { subject: subject.uri, actor });
	}

	/** `actor`'s follows of `subject`, for a change to them, which can't be made while the directory is down. */
	private async available(subject: Followable, actor: string): Promise<string[]> {
		try {
			return (await this.status(subject, actor)).follows;
		} catch (error) {
			if (!(error instanceof HappyViewError)) throw error;
			this.core.logger.warn('could not look up follows', { err: error });
			throw new UserError("Following isn't available right now. Try again in a minute.", 503);
		}
	}

	/**
	 * Waits for the directory to serve `actor`'s follows of `subject` as `follows`. When it doesn't in time, HappyView
	 * re-reads the actor's follows from their PDS.
	 */
	private async awaitFollows(subject: Followable, actor: string, follows: string[]): Promise<void> {
		const served = async () => (await this.status(subject, actor)).follows.join(' ') === follows.join(' ');

		if (await awaitIndexed(served, this.indexWaitMs)) return;
		this.core.logger.warn('the directory has not caught up with a follow yet', { subject: subject.uri, actor });
		await reindex(this.directory, this.core.logger, this.flags, COLLECTION.follow, [actor]);
	}
}
