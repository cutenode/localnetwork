import { isExpectedSessionError } from '@atproto/oauth-client-node';
import { type Capability, capabilitiesIn, type SpaceKind } from '#lib/capabilities.ts';
import { ATGRP, COLLECTION, SPACE_TYPE } from '#lib/nsid.ts';
import type { Viewer } from '#lib/types.ts';
import { SpaceCredentialManager, XrpcResponseError } from '../atproto/credentials';
import type { IdentityResolver } from '../atproto/identity';
import { isValidRecord } from '../atproto/lexicons';
import type { RepoClient, RootRepoClient } from '../atproto/repo-client';
import { spaceUri } from '../atproto/spaces';
import type { AuditEvent, AuditLog } from '../audit/log';
import { ForbiddenError, UserError } from '../core';
import { type Db, nowIso } from '../db';
import type { Logger } from '../logger';
import { actorRole } from '../services/requests';
import { SpaceReader, SpaceUnavailableError } from '../sync/space-reader';

/** A group's shared session: writes to its repo and spaces, and the delegation tokens its space reads trade in. */
export type GroupClient = RepoClient & Pick<RootRepoClient, 'getDelegationToken'>;

/** Whether Local Network holds a group's session: never granted, held, or ended by the group. */
export type GroupConnection = 'none' | 'connected' | 'disconnected';

/** A group's session is gone, so what needs it is off until a member signs in as the group again. */
export class GroupDisconnectedError extends UserError {
	constructor() {
		super('Local Network is disconnected from this group', 409);
		this.name = 'GroupDisconnectedError';
	}
}

/** What a write through a group's session goes in the audit log as. The actor and their role come from who wrote. */
export type GroupAuditEvent = Omit<AuditEvent, 'actor' | 'actorRole'>;

type Membership = { roles: string[] };

type RoleCapabilities = { capabilities: string[] };

/**
 * Local Network's shared session with each group (ADR 0022). Local Network's own account approves the grant as the
 * group's `bot` member, and every member's and staff's writes then go through that one session: the host checks only
 * its own vocabulary against the bot's roles, so each write first asks the writer's capabilities here. A group that ends
 * the session turns off what needs it.
 */
export class GroupSessions {
	/** Each group's space reads, by group DID, minting credentials with its session's delegation tokens. */
	private readonly readers = new Map<string, SpaceReader>();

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

	async connection(group: string): Promise<GroupConnection> {
		const row = await this.row(group);

		if (!row) return 'none';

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
		const space = spaceUri(group, type, 'self');

		try {
			const record = await this.ending(group, () => this.reader(group).get({ space, repo: group, collection, rkey }));

			return record?.value ?? null;
		} catch (error) {
			// A space the group has written nothing to yet has no repo of the group's in it. The space reader wraps what a
			// host answered in a SpaceUnavailableError.
			const cause = error instanceof SpaceUnavailableError ? error.cause : error;

			if (cause instanceof XrpcResponseError && cause.error === 'RepoNotFound') return null;
			throw error;
		}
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
			throw new GroupDisconnectedError();
		}
	}

	private reader(group: string): SpaceReader {
		const existing = this.readers.get(group);

		if (existing) return existing;

		const { identity, logger } = this.deps;
		const credentials = new SpaceCredentialManager({ source: async () => this.client(group), identity, logger });
		const created = new SpaceReader({ credentials, identity, logger });

		this.readers.set(group, created);

		return created;
	}

	private async connected(group: string) {
		const row = await this.row(group);

		if (!row || row.endedAt) throw new GroupDisconnectedError();

		return row;
	}

	private row(group: string) {
		return this.deps.db.selectFrom('groupSession').selectAll().where('did', '=', group).executeTakeFirst();
	}
}
