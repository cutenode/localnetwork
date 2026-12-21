import type { z } from 'zod';
import { epkGrantSchema } from '#lib/epk-schema.ts';
import { COLLECTION } from '#lib/nsid.ts';
import { parsePerformerUri } from '#lib/server/performer-uri.ts';
import { listAllSpaceRecords, type RootRepoClient } from '../atproto/repo-client';
import { backstageSpace, epkRequestSpace, epkSpace, rkeyOf } from '../atproto/spaces';
import type { Core } from '../core';
import type { IndexedRepo } from '../happyview/indexed';
import { KeyedLock } from '../keyed-lock';
import { openedPerformers } from './bookings';
import { type MemberSync, reconcileMembers } from './space-members';

/**
 * Whether someone who starts answering a performer's bookings now has a part in one: it's still being worked out, or
 * it's confirmed for a show that hasn't happened yet (or has no date), which the performer still announces and plays.
 * Past shows, declines, and cancellations are settled, and their threads stay with the people who had them.
 */
function isLiveBooking(status: string, showDate: string | null): boolean {
	if (status === 'open' || status === 'negotiating') return true;

	return status === 'confirmed' && (showDate === null || Date.parse(showDate) > Date.now());
}

type Grant = z.infer<typeof epkGrantSchema>;

/**
 * A space whose member list follows the people who act for a performer. Someone who stops holding the capability leaves
 * every space it gave them.
 */
type FollowingSpace = Omit<MemberSync, 'wanted'> & {
	/** Whether they write to it, or only read it. */
	write: boolean;
	/** Who reads it whoever acts for the performer: the people granted a press kit. */
	readers: string[];
};

/** The people a performer's spaces follow: who holds presskits.manage, and who answers its bookings. */
export type FollowedPeople = { pressKits: string[]; bookings: string[] };

/** A performer by the URI its press kits and threads name, and its space's key, which its press kit spaces share. */
export type FollowedPerformer = { uri: string; skey: string };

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

	private readonly grantLock = new KeyedLock();

	async sync(performer: FollowedPerformer, people: FollowedPeople): Promise<void> {
		for (const space of await this.bookingSpaces(performer.uri)) await this.syncSpace(space, people.bookings);

		await this.granting(performer.uri, async () => {
			for (const space of await this.pressKitSpaces(performer)) await this.syncSpace(space, people.pressKits);
		});
	}

	/**
	 * Runs `task`, a change to who's let into the performer `uri`'s press kits, one at a time with the sync of their
	 * spaces, which reads the grants before it brings the members in line. Without it, someone removed between the two
	 * would be added back.
	 */
	granting<T>(uri: string, task: () => Promise<T>): Promise<T> {
		return this.grantLock.run(uri, task);
	}

	/**
	 * The performer's backstage, once someone has made one, where its press kit managers read and write, its request
	 * space, once someone has asked or been let in, which only they read, and the spaces of the press kits the root holds
	 * for it, which they read beside the people granted access. A grant whose reader didn't join gets them in here.
	 */
	private async pressKitSpaces({ uri: performer, skey }: FollowedPerformer): Promise<FollowingSpace[]> {
		const root = await this.core.root();
		const spaces: FollowingSpace[] = [];
		const backstage = backstageSpace(root.did, skey);
		const requests = epkRequestSpace(root.did, skey);

		const managed = { joinable: true, others: [], readers: [] };

		if (await root.getSpace(backstage)) spaces.push({ ...managed, uri: backstage, write: true });

		const asked = await root.getSpace(requests);

		if (asked) spaces.push({ ...managed, uri: requests, write: false });

		let granted: Grant[] = [];

		try {
			if (asked) granted = await this.grants(root, requests);
		} catch (error) {
			// Without the grants, the sync can't tell a grantee from a manager who left, so it leaves the press kits' spaces
			// for next time.
			this.core.logger.warn("could not read a performer's press kit grants", { err: error, space: requests });

			return spaces;
		}

		for (const { uri, value } of await this.indexed.listAll(root.did, COLLECTION.epk, { strict: true })) {
			if (value.performer !== performer) continue;
			const space = epkSpace(root.did, rkeyOf(uri));
			const readers = granted.filter((grant) => grant.epk === uri).map((grant) => grant.subject);
			spaces.push({ ...managed, uri: space, write: false, readers });
		}

		return spaces;
	}

	/** The root's grant records in `space`. */
	private async grants(root: RootRepoClient, space: string): Promise<Grant[]> {
		const records = await listAllSpaceRecords(root, { space, repo: root.did, collection: COLLECTION.epkGrant });

		return records.flatMap((record) => epkGrantSchema.safeParse(record.value).data ?? []);
	}

	/**
	 * The performer's booking threads: the promoter stays in each, and only live ones take new people. The promoter can
	 * rewrite their inquiry to point anywhere, so a thread counts only when the opening record the root wrote names the
	 * performer. A DJ stays in their own threads as their performer, whoever else answers for them.
	 */
	private async bookingSpaces(performer: string): Promise<FollowingSpace[]> {
		const ref = parsePerformerUri(this.core.rootDid, performer);
		const dj = ref?.kind === 'dj' ? [ref.did] : [];
		const opened = await openedPerformers(this.core, performer).execute();
		const spaces = [...new Set(opened.map((row) => row.spaceUri))];

		if (spaces.length === 0) return [];

		const threads = await this.core.db
			.selectFrom('bookingThread')
			.select(['spaceUri', 'promoterDid', 'status', 'showDate'])
			.where('spaceUri', 'in', spaces)
			.execute();

		return threads.map((thread) => ({
			uri: thread.spaceUri,
			joinable: isLiveBooking(thread.status, thread.showDate),
			write: true,
			others: [thread.promoterDid, ...dj],
			readers: [],
			ledger: {
				recorded: () => this.recordedBookingManagers(thread.spaceUri),
				record: (managers: string[]) => this.recordBookingManagers(thread.spaceUri, managers)
			}
		}));
	}

	private async syncSpace(space: FollowingSpace, people: string[]): Promise<void> {
		const access = { read: true, write: space.write };
		const reader = { read: true, write: false };

		const wanted = new Map([
			...space.readers.map((did) => [did, reader] as const),
			...people.map((did) => [did, access] as const)
		]);

		await reconcileMembers(this.core, { ...space, wanted });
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
