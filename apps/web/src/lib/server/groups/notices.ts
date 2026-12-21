import type { JsonObject } from '@atproto/lex-json';
import type { SpaceKind } from '#lib/capabilities.ts';
import type { NotifyRegistration } from '../atproto/credentials';
import type { IdentityResolver } from '../atproto/identity';
import { parseSpaceUri, spaceRecordUri } from '../atproto/spaces';
import { newToken, sameToken } from '../auth/session';
import { type Db, nowIso } from '../db';
import type { Logger } from '../logger';
import type { NotificationKind } from '../notifications/kinds';
import type { Notifier, NotifyInput } from '../notifications/notifier';
import type { GroupSessions } from './sessions';

/** What a notice's update says. A repoWrite names its writer and the revision it wrote. */
export type GroupUpdate = { $type: string; repo?: string; repoRev?: string };

/** A record in a group space that a notice led to, read on demand, for a teller to decide who hears about it. */
export type ToldRecord = {
	group: string;
	/** The kind of Local Network's space under the group. */
	kind: SpaceKind;
	handle: string | null;
	spaceType: string;
	repo: string;
	rkey: string;
	uri: string;
	cid: string;
	/** Whether the write made the record rather than changed it. */
	created: boolean;
	value: JsonObject;
};

/** Who hears about a record of one collection in a group space, and what, or null for nobody. One file in tellers/. */
export type Teller = { collection: string; tell: (record: ToldRecord) => NotifyInput<NotificationKind> | null };

/** Every teller in tellers/, by the collection it tells about, so telling about another only needs a file. */
const TELLERS = new Map(
	Object.values(import.meta.glob<Teller>('./tellers/*.ts', { eager: true, import: 'default' })).map((teller) => [
		teller.collection,
		teller
	])
);

/**
 * The notices group hosts send for the group spaces Local Network reads (ADR 0022). A notice names a writer, not a
 * record, so each writer's last revision is kept per space, and what it wrote since is read on demand through the
 * group's session to decide who to tell. Nothing from a record is kept.
 */
export class GroupNotices {
	constructor(
		private readonly deps: {
			db: Db;
			logger: Logger;
			identity: IdentityResolver;
			groups: Pick<GroupSessions, 'connectedKind' | 'changes' | 'readRecord' | 'renew'>;
			notify: Notifier['notify'];
			/** The base URL a group host sends notices to, or null to register for none. */
			endpoint: string | null;
		}
	) {}

	/** What a read of a group space registers, so its host sends the space's notices here with the space's token. */
	async registration(space: string): Promise<NotifyRegistration | null> {
		const { db, endpoint } = this.deps;

		if (!endpoint) return null;

		await db
			.insertInto('groupSpace')
			.values({ spaceUri: space, notifyToken: newToken(), createdAt: nowIso() })
			.onConflict((oc) => oc.doNothing())
			.execute();

		const { notifyToken } = await db
			.selectFrom('groupSpace')
			.select('notifyToken')
			.where('spaceUri', '=', space)
			.executeTakeFirstOrThrow();

		return { endpoint, token: notifyToken };
	}

	/**
	 * Whether `token` is the one registered for `space`. Only the host the group's DID names was given it, so a notice
	 * carrying it comes from the group's own host.
	 */
	async isRegistered(space: string, token: string): Promise<boolean> {
		const row = await this.deps.db
			.selectFrom('groupSpace')
			.select('notifyToken')
			.where('spaceUri', '=', space)
			.executeTakeFirst();

		return sameToken(row?.notifyToken, token);
	}

	/**
	 * Acts on a notice for a registered `space`. A group whose session ended, or whose account isn't active, is told
	 * nothing more.
	 */
	async handle(space: string, update: GroupUpdate): Promise<void> {
		const { groups, db, logger } = this.deps;
		const ref = parseSpaceUri(space);

		if (!ref) throw new Error(`Not a space URI: ${space}`);
		const kind = await groups.connectedKind(ref.authority);

		if (!kind) {
			logger.info('ignored a notice for a group without a session or an active account', { space });

			return;
		}

		switch (update.$type) {
			case 'com.atproto.space.defs#repoWrite':
				if (update.repo) {
					await this.written({
						space,
						group: ref.authority,
						kind,
						spaceType: ref.type,
						repo: update.repo,
						rev: update.repoRev
					});
				}

				return;
			case 'com.atproto.space.defs#repoRemoved':
				await db
					.deleteFrom('groupSpaceCursor')
					.where('spaceUri', '=', space)
					.where('repoDid', '=', update.repo ?? '')
					.execute();

				return;
			case 'com.atproto.space.notifySpaceUpdate#registrationExpired':
				await groups.renew(ref.authority, space);

				return;
			case 'com.atproto.space.notifySpaceUpdate#spaceDeleted':
				// Only the registration is kept. A space read again registers again.
				await db.deleteFrom('groupSpace').where('spaceUri', '=', space).execute();
		}
	}

	/**
	 * Reads what `repo` wrote since its cursor and tells whoever each record's teller says. A record that can't be
	 * read tells nobody.
	 */
	private async written(input: {
		space: string;
		group: string;
		kind: SpaceKind;
		spaceType: string;
		repo: string;
		/** The revision the notice says the writer wrote. */
		rev?: string;
	}): Promise<void> {
		const { db, groups, identity, logger, notify } = this.deps;
		const { space, group, kind, spaceType, repo } = input;

		const cursor = await db
			.selectFrom('groupSpaceCursor')
			.select('rev')
			.where('spaceUri', '=', space)
			.where('repoDid', '=', repo)
			.executeTakeFirst();

		const { ops, rev } = await groups.changes(group, { space, repo, since: cursor?.rev });
		// Without a cursor, only the write the notice names is news, and the cursor starts there: the rest was there before
		// the space was registered.
		const news = cursor ? ops : ops.filter((op) => op.rev === input.rev);
		const reached = cursor ? rev : input.rev;

		for (const op of news) {
			const teller = TELLERS.get(op.collection);

			if (!teller || !op.cid) continue;
			const { collection, rkey } = op;

			const value = await groups.readRecord(group, { space, repo, collection, rkey }).catch((error) => {
				logger.warn('could not read a group record a notice named', { err: error, space, collection });

				return null;
			});

			if (!value) continue;

			const told = teller.tell({
				group,
				kind,
				handle: (await identity.resolve(group)).handle,
				spaceType,
				repo,
				rkey,
				uri: spaceRecordUri(space, repo, collection, rkey),
				cid: op.cid,
				created: op.prev === null,
				value
			});

			if (told) await notify(told);
		}

		if (!reached) return;

		await db
			.insertInto('groupSpaceCursor')
			.values({ spaceUri: space, repoDid: repo, rev: reached })
			.onConflict((oc) => oc.columns(['spaceUri', 'repoDid']).doUpdateSet({ rev: reached }))
			.execute();
	}
}
