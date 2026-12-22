import { isExpectedSessionError } from '@atproto/oauth-client-node';
import { type Capability, capabilitiesIn, type SpaceKind } from '#lib/capabilities.ts';
import { ATGRP, COLLECTION, SPACE_TYPE } from '#lib/nsid.ts';
import type { Viewer } from '#lib/types.ts';
import { COMMIT_MAC_PROFILE } from '@atproto/space';
import { z } from 'zod';
import type { AccountStatus } from '../atproto/account-status';
import { type NotifyRegistration, readAnswer, SpaceCredentialManager, XrpcResponseError } from '../atproto/credentials';
import type { IdentityResolver } from '../atproto/identity';
import { isValidRecord } from '../atproto/lexicons';
import type { RepoClient, RootRepoClient, StoredRecord } from '../atproto/repo-client';
import { parseSpaceUri, spaceUri } from '../atproto/spaces';
import type { AuditEvent, AuditLog } from '../audit/log';
import { ForbiddenError, UserError } from '../core';
import { type Db, nowIso } from '../db';
import type { Logger } from '../logger';
import { actorRole } from '../services/requests';
import { type SpaceRecord, SpaceReader, SpaceUnavailableError } from '../sync/space-reader';

/** A group's shared session: writes to its repo and spaces, and the delegation tokens its space reads trade in. */
export type GroupClient = RepoClient & Pick<RootRepoClient, 'getDelegationToken'>;

/**
 * Whether Local Network holds a group's session: never granted, held, or ended by the group. A group held or ended
 * whose account is deactivated, taken down, suspended or deleted is inactive, as a person's account would be (ADR 0020).
 */
export type GroupConnection = 'none' | 'connected' | 'disconnected' | 'inactive';

/** `group`'s session is gone, so what needs it is off until a member signs in as the group again. */
export class GroupDisconnectedError extends UserError {
	constructor(readonly group: string) {
		super('Local Network is disconnected from this group', 409);
		this.name = 'GroupDisconnectedError';
	}
}

/** `group`'s account isn't active, so nothing of it is read or written, as for a person's (ADR 0020). */
export class GroupInactiveError extends UserError {
	constructor(readonly group: string) {
		super("This group's account isn't active", 404);
		this.name = 'GroupInactiveError';
	}
}

/** What a write through a group's session goes in the audit log as. The actor and their role come from who wrote. */
export type GroupAuditEvent = Omit<AuditEvent, 'actor' | 'actorRole'>;

type Membership = { roles: string[] };

type RoleCapabilities = { capabilities: string[] };

/** A group's space reads: credentials minted with its session's delegation tokens, and the reader that checks records with them. */
type GroupReaders = { credentials: SpaceCredentialManager; records: SpaceReader };

/**
 * A listRepoOps page, values left out. Its ops only point at records, so its commit MAC isn't checked: each record
 * they name is read on its own, checked against its MAC.
 */
const opsPage = z.object({
	ops: z.array(
		z.object({
			rev: z.string(),
			collection: z.string(),
			rkey: z.string(),
			cid: z.string().nullable(),
			prev: z.string().nullable()
		})
	),
	commit: z.object({ rev: z.string() }),
	cursor: z.string().optional()
});

/** The most ops one read of a writer's changes takes. */
const OPS_PAGE = 500;

/**
 * Local Network's shared session with each group (ADR 0022). Local Network's own account approves the grant as the
 * group's `bot` member, and every member's and staff's writes then go through that one session: the host checks only
 * its own vocabulary against the bot's roles, so each write first asks the writer's capabilities here. A group that ends
 * the session turns off what needs it.
 */
export class GroupSessions {
	/** Each group's space reads, by group DID. Its credentials register the spaces read for their notices. */
	private readonly readers = new Map<string, GroupReaders>();

	constructor(
		private readonly deps: {
			db: Db;
			logger: Logger;
			identity: IdentityResolver;
			audit: AuditLog;
			/** Who the audit log says noticed a session end, since the group ending it never tells us. */
			rootDid: string;
			/**
			 * The group's OAuth session as a client. It throws what restoring threw, which isExpectedSessionError says means
			 * the group ended it, or that there's none to restore.
			 */
			client: (group: string) => Promise<GroupClient>;
			/**
			 * Has Local Network's bot approve its own sign-in as `group` and keeps the session (OAuthService.approveAsBot):
			 * the scope granted.
			 */
			approve: (group: string, kind: SpaceKind) => Promise<string>;
			/** The registration a read of a group space asks for, so its host sends the space's notices here. */
			notify?: (space: string) => Promise<NotifyRegistration | null>;
			/** Whether pauseGroupReads is on, which stops every read of a group space. */
			paused?: () => Promise<boolean>;
			/** The group account's status, as its host answers getRepoStatus (AccountStatuses.status). */
			accountStatus: (group: string) => Promise<AccountStatus>;
		}
	) {}

	/**
	 * Links `group` to Local Network for `actor`, a member the host just signed in as it: Local Network's bot approves
	 * its own grant, and the session it gets is the group's shared one. Refused before anything is approved when only
	 * staff may change the group's kind.
	 */
	async link(input: { group: string; kind: SpaceKind; actor: Viewer }): Promise<void> {
		await this.assertKind(input);
		await this.connect({ ...input, scope: await this.deps.approve(input.group, input.kind) });
	}

	/**
	 * Keeps the session `group` granted Local Network, replacing any before it, with `actor` as who linked it. A group's
	 * kind is the kind of Local Network's space under it, so only staff change it once it's set.
	 */
	async connect(input: { group: string; kind: SpaceKind; actor: Viewer; scope: string }): Promise<void> {
		const { group, kind, actor, scope } = input;
		await this.assertKind(input);
		const now = nowIso();

		await this.deps.db
			.insertInto('groupSession')
			.values({ did: group, kind, grantedScope: scope, createdAt: now, updatedAt: now })
			.onConflict((oc) => oc.column('did').doUpdateSet({ kind, grantedScope: scope, updatedAt: now, endedAt: null }))
			.execute();
		this.readers.delete(group);

		await this.deps.audit.record({
			actor: actor.did,
			actorRole: actorRole(actor),
			action: 'group.connect',
			subject: group,
			subjectKind: 'group',
			summary: 'Linked the group to Local Network',
			details: { kind, scope }
		});
	}

	private async assertKind({ group, kind, actor }: { group: string; kind: SpaceKind; actor: Viewer }): Promise<void> {
		const held = await this.row(group);

		if (held && held.kind !== kind && !actor.isStaff) {
			throw new ForbiddenError(`Only staff can make this ${held.kind} a ${kind}`);
		}
	}

	/** The kind of an active group whose session Local Network holds, or null. */
	async connectedKind(group: string): Promise<SpaceKind | null> {
		const row = await this.row(group);

		return row && !row.endedAt && (await this.isActive(group)) ? row.kind : null;
	}

	async connection(group: string): Promise<GroupConnection> {
		const row = await this.row(group);

		if (!row) return 'none';

		if (!(await this.isActive(group))) return 'inactive';

		return row.endedAt ? 'disconnected' : 'connected';
	}

	/**
	 * Runs `write` through `group`'s session for `actor`, once they hold `capability` there (staff always do), and
	 * audits it as `event`. Refuses a group whose session ended, noticing an end the write itself runs into.
	 */
	async write<T>(
		actor: Viewer,
		group: string,
		capability: Capability,
		event: GroupAuditEvent,
		write: (client: GroupClient) => Promise<T>
	): Promise<T> {
		const client = await this.client(group);
		const allowed = actor.isStaff || (await this.capabilities(group, actor.did)).includes(capability);

		if (!allowed) {
			this.deps.logger.info('refused a group write without its capability', { group, actor: actor.did, capability });
			throw new ForbiddenError();
		}

		const result = await this.ending(group, () => write(client));

		await this.deps.audit.record({
			...event,
			actor: actor.did,
			actorRole: actorRole(actor),
			details: { ...event.details, group }
		});

		return result;
	}

	/**
	 * What `member` can do for `group`: the union of the capability sets of their roles in its membership, each a
	 * `computer.localnetwork.role` in Local Network's space under the group, kept to what the group's kind offers. None
	 * for someone who isn't a member.
	 */
	async capabilities(group: string, member: string): Promise<Capability[]> {
		const kind = (await this.connected(group)).kind;
		const membership = await this.read(group, ATGRP.members, ATGRP.membership, member);

		if (!membership || !isValidRecord<Membership>(ATGRP.membership, membership)) return [];

		const sets = await Promise.all(
			membership.roles.map((role) => this.read(group, SPACE_TYPE[kind], COLLECTION.role, role))
		);

		const held = sets.flatMap((set) =>
			set && isValidRecord<RoleCapabilities>(COLLECTION.role, set) ? set.capabilities : []
		);

		return capabilitiesIn(kind, held);
	}

	/** A record the group wrote in one of its spaces (`type`, key `self`), read through its session; null if none. */
	async read(group: string, type: string, collection: string, rkey: string) {
		const record = await this.get({ space: spaceUri(group, type, 'self'), repo: group, collection, rkey });

		return record?.value ?? null;
	}

	/**
	 * A record in a group's space, read from the group's host through its session and checked against its MAC; null if
	 * none.
	 */
	async get(input: { space: string; repo: string; collection: string; rkey: string }): Promise<StoredRecord | null> {
		try {
			return await this.reading(input.space, ({ records }) => records.get(input));
		} catch (error) {
			// A space the writer has written nothing to yet has no repo of theirs in it. The space reader wraps what a host
			// answered in a SpaceUnavailableError.
			const cause = error instanceof SpaceUnavailableError ? error.cause : error;

			if (cause instanceof XrpcResponseError && cause.error === 'RepoNotFound') return null;
			throw error;
		}
	}

	/** Every record in `collection` across a group space's writers, read from the group's host through its session. */
	list(input: { space: string; collection: string }): Promise<SpaceRecord[]> {
		return this.reading(input.space, ({ records }) => records.list(input));
	}

	/**
	 * What `repo` changed in a group's `space` after revision `since` (from its start without one), a page at a time, and
	 * the revision that reads up to, if any. The ops are only pointers: get reads and checks what they name.
	 */
	async changes(input: { space: string; repo: string; since?: string }) {
		const { space, repo, since } = input;
		const nsid = 'com.atproto.space.listRepoOps';

		const page = await this.reading(space, ({ credentials }) =>
			credentials.readVerified(repo, async ({ pds }, kemKey) => {
				const { response } = await credentials.macRequest({
					space,
					service: pds,
					audience: repo,
					nsid,
					params: { space, repo, since, limit: OPS_PAGE, excludeValues: true },
					mac: { profile: COMMIT_MAC_PROFILE, kemKey }
				});

				const text = await response.text();

				return readAnswer(nsid, () => opsPage.parse(JSON.parse(text)));
			})
		);

		// A longer log is read on from its last op by the next notice.
		return { ops: page.ops, rev: page.cursor ? page.ops.at(-1)?.rev : page.commit.rev };
	}

	/** Asks `group`'s host for a fresh credential for `space`, which registers for its notices again. */
	async renew(group: string, space: string): Promise<void> {
		const { credentials } = this.reader(group);
		credentials.invalidate(space);
		await this.ending(group, () => credentials.get(space));
	}

	/** Marks `group`'s session ended, so its pages say Local Network is disconnected. */
	private async end(group: string, cause: unknown): Promise<void> {
		this.readers.delete(group);
		const now = nowIso();

		const ended = await this.deps.db
			.updateTable('groupSession')
			.set({ endedAt: now, updatedAt: now })
			.where('did', '=', group)
			.where('endedAt', 'is', null)
			.executeTakeFirst();

		if (!ended.numUpdatedRows) return;
		this.deps.logger.info("a group ended Local Network's session", { group, err: cause });

		await this.deps.audit.record({
			actor: this.deps.rootDid,
			actorRole: 'system',
			action: 'group.disconnect',
			subject: group,
			subjectKind: 'group',
			summary: "The group ended Local Network's session",
			via: 'system'
		});
	}

	/** The session's client, refusing a group with none and noticing one the group ended. */
	private async client(group: string): Promise<GroupClient> {
		await this.connected(group);

		return this.ending(group, () => this.deps.client(group));
	}

	/**
	 * Runs `read` with the readers of the group that is `space`'s authority. While pauseGroupReads is on, the space is
	 * unavailable and its host isn't asked. Refused once the group's account isn't active, even with a credential still
	 * in hand.
	 */
	private async reading<T>(space: string, read: (readers: GroupReaders) => Promise<T>): Promise<T> {
		const group = parseSpaceUri(space)?.authority;

		if (!group) throw new Error(`Not a space URI: ${space}`);

		if (await this.deps.paused?.()) {
			this.deps.logger.info('group reads paused', { space, flag: 'pauseGroupReads' });
			throw new SpaceUnavailableError(space, new Error('pauseGroupReads is on'));
		}

		await this.connected(group);

		return this.ending(group, () => read(this.reader(group)));
	}

	/** Runs `call`, and when it fails because the session ended, marks it so and says so. */
	private async ending<T>(group: string, call: () => Promise<T>): Promise<T> {
		try {
			return await call();
		} catch (error) {
			const cause = error instanceof SpaceUnavailableError ? error.cause : error;

			// The session's own client already noticed the end, under a space read that wraps it.
			if (cause instanceof GroupDisconnectedError) throw cause;

			if (!isExpectedSessionError(cause)) throw error;
			await this.end(group, cause);
			throw new GroupDisconnectedError(group);
		}
	}

	private reader(group: string): GroupReaders {
		const existing = this.readers.get(group);

		if (existing) return existing;

		const { identity, logger, notify } = this.deps;
		const source = async () => this.client(group);
		const credentials = new SpaceCredentialManager({ source, identity, logger, notify });
		const created = { credentials, records: new SpaceReader({ credentials, identity, logger }) };

		this.readers.set(group, created);

		return created;
	}

	private async connected(group: string) {
		const row = await this.row(group);

		if (!row || row.endedAt) throw new GroupDisconnectedError(group);

		if (!(await this.isActive(group))) {
			this.deps.logger.info('refused to use the session of an inactive group', { group });
			throw new GroupInactiveError(group);
		}

		return row;
	}

	private async isActive(group: string): Promise<boolean> {
		return (await this.deps.accountStatus(group)) === 'active';
	}

	private row(group: string) {
		return this.deps.db.selectFrom('groupSession').selectAll().where('did', '=', group).executeTakeFirst();
	}
}
