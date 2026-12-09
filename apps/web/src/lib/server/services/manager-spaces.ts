import type { z } from 'zod';
import { epkGrantSchema } from '#lib/epk-schema.ts';
import { COLLECTION } from '#lib/nsid.ts';
import { listAllSpaceRecords, type RootRepoClient } from '../atproto/repo-client';
import { backstageSpace, epkRequestSpace, epkSpace, rkeyOf } from '../atproto/spaces';
import type { Core } from '../core';
import type { IndexedRepo } from '../happyview/indexed';
import { auditedProjects, openedProjects } from './bookings';
import { type MemberSync, reconcileMembers } from './space-members';

/**
 * Whether a manager who joins the project now has a part in a booking: it's still being worked out, or it's confirmed
 * for a show that hasn't happened yet (or has no date), which the team still announces and plays. Past shows,
 * declines, and cancellations are settled, and their threads stay with the managers who had them.
 */
function isLiveBooking(status: string, showDate: string | null): boolean {
	if (status === 'open' || status === 'negotiating') return true;

	return status === 'confirmed' && (showDate === null || Date.parse(showDate) > Date.now());
}

type Grant = z.infer<typeof epkGrantSchema>;

/**
 * A space whose member list follows the people who act for a performer. Someone who stops acting for it leaves every
 * space that followed them.
 */
type FollowingSpace = Omit<MemberSync, 'wanted'> & {
	/** Whether they write to it, or only read it. */
	write: boolean;
	/** Who it follows: the performer's press kit managers, or the people who answer its bookings. */
	follows: keyof FollowedPeople;
};

/**
 * The people a performer's spaces follow: who manages its press kits, and who answers its bookings (for a project,
 * its managers both times).
 */
type FollowedPeople = { pressKits: string[]; bookings: string[] };

/** A performer by the URI its press kits and threads name, and its space's key, which its press kit spaces share. */
type FollowedPerformer = { uri: string; skey: string };

/**
 * Keeps the member lists of a performer's press kit spaces and booking threads in step with the people who act for it.
 * Each sync compares them with a space's live member list rather than with the last change, so running it again does
 * nothing, and a sync that failed part way is finished by the next one.
 */
export class ManagerSpaces {
	constructor(
		private readonly core: Core,
		/** Where the root's press kits are read; a HappyView that's down fails the sync, which runs again later. */
		private readonly indexed: IndexedRepo
	) {}

	async sync(performer: FollowedPerformer, people: FollowedPeople): Promise<void> {
		const spaces = [...(await this.bookingSpaces(performer.uri)), ...(await this.pressKitSpaces(performer))];

		for (const space of spaces) await this.syncSpace(space, people[space.follows]);
	}

	/**
	 * The project's backstage, once a manager has made one, where managers read and write, its request space, once
	 * someone has asked or been let in, which only managers read, and the spaces of the press kits the root holds for it,
	 * which managers read beside the people granted access, who stay.
	 */
	private async pressKitSpaces({ uri: projectUri, skey }: FollowedPerformer): Promise<FollowingSpace[]> {
		const root = await this.core.root();
		const spaces: FollowingSpace[] = [];
		const backstage = backstageSpace(root.did, skey);
		const requests = epkRequestSpace(root.did, skey);

		if (await root.getSpace(backstage))
			spaces.push({ uri: backstage, joinable: true, write: true, others: [], follows: 'pressKits' });

		const asked = await root.getSpace(requests);

		if (asked) spaces.push({ uri: requests, joinable: true, write: false, others: [], follows: 'pressKits' });

		let granted: Grant[] = [];

		try {
			if (asked) granted = await this.grants(root, requests);
		} catch (error) {
			// Without the grants, the sync can't tell a grantee from a manager who left, so it leaves the press kits' spaces
			// for next time.
			this.core.logger.warn("could not read a project's press kit grants", { err: error, space: requests });

			return spaces;
		}

		for (const { uri, value } of await this.indexed.listAll(root.did, COLLECTION.epk, { strict: true })) {
			if (value.project !== projectUri) continue;
			const space = epkSpace(root.did, rkeyOf(uri));
			const others = granted.filter((grant) => grant.epk === uri).map((grant) => grant.subject);
			spaces.push({ uri: space, joinable: true, write: false, others, follows: 'pressKits' });
		}

		return spaces;
	}

	/** The root's grant records in `space`. */
	private async grants(root: RootRepoClient, space: string): Promise<Grant[]> {
		const records = await listAllSpaceRecords(root, { space, repo: root.did, collection: COLLECTION.epkGrant });

		return records.flatMap((record) => epkGrantSchema.safeParse(record.value).data ?? []);
	}

	/**
	 * The project's booking threads: the promoter stays in each, and only live ones take new managers. The promoter can
	 * rewrite their inquiry to point anywhere, so a thread counts only when a record the root wrote ties it to the
	 * project: its opening record, or for a thread opened before that named one, its audit entry.
	 */
	private async bookingSpaces(projectUri: string): Promise<FollowingSpace[]> {
		const { db } = this.core;

		const named = await Promise.all([
			db.selectFrom('bookingThread').select('spaceUri').where('projectUri', '=', projectUri).execute(),
			openedProjects(this.core, projectUri).execute(),
			auditedProjects(this.core, { project: projectUri })
		]);

		const spaces = [...new Set(named.flat().map((row) => row.spaceUri))];

		if (spaces.length === 0) return [];

		const [threads, opened, audited] = await Promise.all([
			db
				.selectFrom('bookingThread')
				.select(['spaceUri', 'promoterDid', 'status', 'showDate'])
				.where('spaceUri', 'in', spaces)
				.execute(),
			openedProjects(this.core).where('spaceUri', 'in', spaces).execute(),
			auditedProjects(this.core, { spaces })
		]);

		const openedBy = new Map(opened.map((row) => [row.spaceUri, row.project]));
		const auditedBy = new Map(audited.map((row) => [row.spaceUri, row.project]));

		return threads.flatMap((thread) => {
			const space = thread.spaceUri;
			const [fromOpening, fromAudit] = [openedBy.get(space), auditedBy.get(space)];

			if (fromOpening && fromAudit && fromOpening !== fromAudit) {
				this.core.logger.warn(
					'skipping a booking thread whose opening record and audit entry name different projects',
					{ space, opening: fromOpening, audit: fromAudit }
				);

				return [];
			}

			if ((fromOpening ?? fromAudit) !== projectUri) {
				this.core.logger.info('skipping a booking thread no root record ties to the project', {
					space,
					project: projectUri
				});

				return [];
			}

			return [
				{
					uri: space,
					joinable: isLiveBooking(thread.status, thread.showDate),
					write: true,
					others: [thread.promoterDid],
					follows: 'bookings' as const,
					ledger: {
						recorded: () => this.recordedBookingManagers(space),
						record: (managers: string[]) => this.recordBookingManagers(space, managers)
					}
				}
			];
		});
	}

	private async syncSpace(space: FollowingSpace, people: string[]): Promise<void> {
		const access = { read: true, write: space.write };
		await reconcileMembers(this.core, { ...space, wanted: new Map(people.map((did) => [did, access])) });
	}

	private async recordedBookingManagers(space: string): Promise<string[]> {
		const rows = await this.core.db
			.selectFrom('bookingParticipant')
			.select('did')
			.where('spaceUri', '=', space)
			.where('role', '=', 'manager')
			.execute();

		return rows.map((row) => row.did);
	}

	private async recordBookingManagers(space: string, managers: string[]): Promise<void> {
		await this.core.db.transaction().execute(async (trx) => {
			let stale = trx.deleteFrom('bookingParticipant').where('spaceUri', '=', space).where('role', '=', 'manager');

			if (managers.length > 0) stale = stale.where('did', 'not in', managers);
			await stale.execute();

			if (managers.length === 0) return;
			await trx
				.insertInto('bookingParticipant')
				.values(managers.map((did) => ({ spaceUri: space, did, role: 'manager' as const })))
				.onConflict((oc) => oc.doNothing())
				.execute();
		});
	}
}
