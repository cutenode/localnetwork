import type { AccountStatuses } from './atproto/account-status';
import type { RepoClient, RootRepoClient } from './atproto/repo-client';
import type { TakedownLookup } from './atproto/takedown-labels';
import type { RootSpaces } from './atproto/spaces';
import type { AuditLog } from './audit/log';
import type { Db } from './db';
import type { Logger } from './logger';
import type { Notifier } from './notifications/notifier';
import type { AccountService } from './services/accounts';
import type { SpaceReads } from './sync/space-reader';

/** What every domain service needs. Built once the root account is connected. */
export type Core = {
	db: Db;
	logger: Logger;
	rootDid: string;
	spaces: RootSpaces;
	/** DIDs configured as admins via ADMIN_DIDS; they cannot be demoted in-app. */
	bootstrapAdmins: string[];
	root: () => Promise<RootRepoClient>;
	userClient: (did: string) => Promise<RepoClient | null>;
	audit: AuditLog;
	accounts: AccountService;
	/** Which accounts are active, asked of their PDS when a page needs to know (ADR 0020). */
	accountStatuses: Pick<AccountStatuses, 'status' | 'inactive'>;
	/** A takedown the moderation labeler has in force on any of the subjects (accounts, records), kept for half an hour. */
	takedowns: TakedownLookup;
	/** Puts an item in people's inboxes. */
	notify: Notifier['notify'];
	/** Notifies the syncer that a new space should be watched. */
	watchSpace?: (space: string) => Promise<void>;
	/** Downloads a blob referenced from a space record, using the root's space credential. */
	fetchSpaceBlob?: (space: string, repoDid: string, cid: string) => Promise<{ bytes: Uint8Array; mimeType: string }>;
	/**
	 * Reads records straight from a space's authority: a space the root is a member of with its credential, and a group's
	 * through the group's shared session.
	 */
	spaceReader: SpaceReads;
	/** Downloads a blob from an account's public repo (at most `maxBytes`). */
	fetchBlob?: (did: string, cid: string, maxBytes: number) => Promise<{ bytes: Uint8Array; mimeType: string }>;
};

/** Thrown for problems the user can fix or should be told about (rendered as form errors). */
export class UserError extends Error {
	constructor(
		message: string,
		readonly status = 400
	) {
		super(message);
		this.name = 'UserError';
	}
}

/** A UserError about one control: its `field` name, and which `row` when rows repeat that name. */
export class FieldError extends UserError {
	constructor(
		message: string,
		readonly field: string,
		readonly row = 0
	) {
		super(message);
		this.name = 'FieldError';
	}
}

export class ForbiddenError extends UserError {
	constructor(message = "You don't have permission to do that") {
		super(message, 403);
		this.name = 'ForbiddenError';
	}
}

/**
 * A write that needs a fresh sign-in: there's no usable OAuth session, or the PDS turned it down for a scope the
 * session wasn't granted, since it was granted before the app asked for that scope. Pages offer signing in again.
 */
export class ReauthError extends UserError {
	constructor(message: string) {
		super(message, 401);
		this.name = 'ReauthError';
	}
}

export class NotFoundError extends UserError {
	constructor(message = 'Not found') {
		super(message, 404);
		this.name = 'NotFoundError';
	}
}
