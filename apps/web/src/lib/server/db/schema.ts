import type { Selectable } from 'kysely';
import type { BookingRole } from '#lib/bookings.page-only.ts';
import type { SpaceKind } from '#lib/capabilities.ts';
import type { NotificationChannel, PausedReason, RequestKind } from '#lib/types.ts';

/**
 * Local index. Most of it is derived from records in atproto repos and spaces and rebuilt by
 * re-syncing them; {@link TABLE_SOURCE} marks which tables, and {@link SERVER_ONLY_COLUMNS} the
 * parts of rebuilt tables a re-sync can't bring back. Those, and ADMIN_DIDS in the config, are what
 * backups have to keep. Public records aren't here: HappyView indexes them.
 * Column names are snake_case in SQLite and camelCase in code.
 */
export interface Database {
	kv: KvTable;
	account: AccountTable;
	webSession: WebSessionTable;
	oauthState: OAuthStoreTable;
	oauthSession: OAuthStoreTable;
	groupSession: GroupSessionTable;
	groupSpace: GroupSpaceTable;
	groupSpaceCursor: GroupSpaceCursorTable;
	request: RequestTable;
	staffRole: StaffRoleTable;
	featureFlag: FeatureFlagTable;
	flagGroup: FlagGroupTable;
	auditEntry: AuditEntryTable;
	auditCopy: AuditCopyTable;
	spaceWatch: SpaceWatchTable;
	syncedRepo: SyncedRepoTable;
	syncRepoRetry: SyncRepoRetryTable;
	pendingProjection: PendingProjectionTable;
	spaceRecord: SpaceRecordTable;
	bookingThread: BookingThreadTable;
	bookingParticipant: BookingParticipantTable;
	bookingEvent: BookingEventTable;
	epkRequest: EpkRequestTable;
	epkGrant: EpkGrantTable;
	epkDraft: EpkDraftTable;
	sharedSpace: SharedSpaceTable;
	spacePerson: SpacePersonTable;
	performer: PerformerTable;
	venue: VenueTable;
	venueBlock: VenueBlockTable;
	unclaimedDj: UnclaimedDjTable;
	party: PartyTable;
	venueApproval: VenueApprovalTable;
	event: EventTable;
	spaceInvite: SpaceInviteTable;
	spaceInviteLink: SpaceInviteLinkTable;
	spaceJoinRequest: SpaceJoinRequestTable;
	geocodeCache: GeocodeCacheTable;
	osmPlace: OsmPlaceTable;
	venuePlaceSuggestion: VenuePlaceSuggestionTable;
	notification: NotificationTable;
	notificationChannel: NotificationChannelTable;
	notificationDelivery: NotificationDeliveryTable;
}

/**
 * Where each table's rows come from. `rebuilt` ones come back from records on the network: the space sync, or for venue
 * blocks, the root's repo at startup. `server-only` ones live only here, so a restore needs them from a backup. A new
 * table has to pick one to type-check, and db.test.ts holds the migrated database to it. @internal
 */
export const TABLE_SOURCE = {
	/** The root's session, when the app first started, HappyView script uploads and listing digests. */
	kv: 'server-only',
	/** Who signed in, with which grant. Handles resolve again; the grants don't. */
	account: 'server-only',
	webSession: 'server-only',
	oauthState: 'server-only',
	oauthSession: 'server-only',
	/** Which groups granted Local Network a session. The OAuth session beside it can't come back. */
	groupSession: 'server-only',
	/** A lost one is registered again on the next read of the space. */
	groupSpace: 'server-only',
	/** A lost one reads only the write a notice names. */
	groupSpaceCursor: 'server-only',
	request: 'rebuilt',
	staffRole: 'rebuilt',
	featureFlag: 'rebuilt',
	flagGroup: 'rebuilt',
	/** The outbox. Entries whose root copy landed come back from it; those still waiting, and every delivery's state, don't. */
	auditEntry: 'server-only',
	auditCopy: 'rebuilt',
	/** Bootstrap watches the root's spaces again; the sync's own bookkeeping starts over with them. */
	spaceWatch: 'rebuilt',
	syncedRepo: 'rebuilt',
	syncRepoRetry: 'rebuilt',
	pendingProjection: 'rebuilt',
	spaceRecord: 'rebuilt',
	bookingThread: 'rebuilt',
	bookingParticipant: 'rebuilt',
	bookingEvent: 'rebuilt',
	epkRequest: 'rebuilt',
	epkGrant: 'rebuilt',
	epkDraft: 'rebuilt',
	sharedSpace: 'rebuilt',
	spacePerson: 'rebuilt',
	performer: 'rebuilt',
	venue: 'rebuilt',
	venueBlock: 'rebuilt',
	party: 'rebuilt',
	venueApproval: 'rebuilt',
	event: 'rebuilt',
	spaceInvite: 'rebuilt',
	spaceInviteLink: 'rebuilt',
	spaceJoinRequest: 'rebuilt',
	/** The root's performer.unclaimed records, for the lineup picker. */
	unclaimedDj: 'rebuilt',
	/** A cache: lookups fetch again, so a restore can go without it. */
	geocodeCache: 'server-only',
	/** A cache of places looked up in OpenStreetMap, which lookups fetch again. */
	osmPlace: 'server-only',
	/** Staff's backfill of venues' OpenStreetMap places, which a new search finds again. */
	venuePlaceSuggestion: 'server-only',
	notification: 'server-only',
	/** Where each person's inbox also goes, their email address included. */
	notificationChannel: 'server-only',
	notificationDelivery: 'server-only'
} as const satisfies Record<keyof Database, 'rebuilt' | 'server-only'>;

/**
 * The columns of rebuilt tables that only the server knows, which a re-sync loses or works out differently. @internal
 */
export const SERVER_ONLY_COLUMNS = {
	/**
	 * A request whose record is gone keeps its row only here: marked deleted after it was decided, or withdrawn. The
	 * root's decision on it can't come back without the request.
	 */
	request: ['deletedAt'],
	/**
	 * The thread's status, judged from status records as first read. A status record rewritten since reads differently on
	 * a re-sync, and so may the moves it allowed.
	 */
	bookingThread: ['status'],
	bookingEvent: ['kind', 'record'],
	/**
	 * What the press kit's rules said when the request came in; a re-sync reads them as they are then. A press kit
	 * request's answer, and the decline that stops its asker asking again, come back from the root's decision record.
	 */
	epkRequest: ['rule'],
	epkDraft: ['publishedRkey']
} as const satisfies { [T in keyof Database]?: readonly (keyof Database[T] & string)[] };

export interface KvTable {
	key: string;
	value: string;
}

export interface AccountTable {
	did: string;
	handle: string | null;
	pdsUrl: string | null;
	spacesCapable: number;
	grantedScope: string | null;
	/** 1 when the last sign-in's grant covers shows and follows, 0 when not, null before the app asked for them. */
	publicWrites: number | null;
	createdAt: string;
	updatedAt: string;
	lastLoginAt: string | null;
}

export interface WebSessionTable {
	tokenHash: string;
	did: string;
	createdAt: string;
	expiresAt: string;
	userAgent: string | null;
}

export interface OAuthStoreTable {
	key: string;
	value: string;
	updatedAt: string;
}

/**
 * A group's shared session with Local Network (ADR 0022), whose OAuth session sits in oauth_session under `group:` and the
 * group's DID. A group that ends it keeps its row, with `endedAt`, so its pages can say Local Network is disconnected.
 */
export interface GroupSessionTable {
	did: string;
	/** Local Network's space under the group is this kind's. */
	kind: SpaceKind;
	grantedScope: string;
	createdAt: string;
	updatedAt: string;
	endedAt: string | null;
}

/** A group space Local Network registered for its host's notices when it read it through the group's session. */
export interface GroupSpaceTable {
	spaceUri: string;
	/** Names the registration, and proves a notice comes from the host it was registered with. */
	notifyToken: string;
	createdAt: string;
}

/** The last revision of a writer's repo in a group space that its notices were read up to. Nothing from its records. */
export interface GroupSpaceCursorTable {
	spaceUri: string;
	repoDid: string;
	rev: string;
}

export type RequestStatus = 'pending' | 'approved' | 'rejected' | 'changes_requested' | 'withdrawn';

export interface RequestTable {
	uri: string;
	cid: string;
	repoDid: string;
	requesterDid: string;
	rkey: string;
	kind: RequestKind;
	/**
	 * What a list request asks staff to list (a DJ's profile), or what a claim is for (a venue's space, or an unclaimed
	 * DJ's record).
	 */
	subjectUri: string | null;
	status: RequestStatus;
	record: string;
	createdAt: string;
	updatedAt: string;
	decisionUri: string | null;
	decidedBy: string | null;
	decidedAt: string | null;
	decisionReason: string | null;
	/** When its requester deleted the root's record of it, after it was decided. The row stays, without the content. */
	deletedAt: string | null;
}

export interface StaffRoleTable {
	did: string;
	role: 'admin' | 'moderator';
	/** The permissions a moderator holds, as a JSON array. */
	permissions: string | null;
	grantedBy: string | null;
	note: string | null;
	uri: string | null;
	cid: string | null;
	createdAt: string;
}

export interface FeatureFlagTable {
	key: string;
	/** 0 when it's turned off for everyone, with its gates kept. */
	enabled: number;
	/** 1 when signed-out visitors have it, or null when its record doesn't say. */
	signedOut: number | null;
	everyone: number;
	percentage: number;
	/** Record keys of its groups, as a JSON array. */
	groupRkeys: string;
	/** Its accounts, as a JSON array. */
	dids: string;
	uri: string;
	updatedBy: string;
	updatedAt: string;
}

export interface FlagGroupTable {
	rkey: string;
	name: string;
	description: string | null;
	/** Its accounts, as a JSON array. */
	members: string;
	uri: string;
	createdAt: string;
	updatedBy: string;
	updatedAt: string;
}

export type CopyStatus = 'pending' | 'written' | 'verified' | 'failed' | 'self' | 'unsupported';

export interface AuditEntryTable {
	id: string;
	seq: number;
	actorDid: string;
	actorRole: string | null;
	action: string;
	subject: string | null;
	subjectKind: string | null;
	summary: string;
	changes: string | null;
	details: string | null;
	outcome: string;
	reason: string | null;
	via: string;
	createdAt: string;
	prevHash: string;
	hash: string;
	rootStatus: CopyStatus;
	rootUri: string | null;
	rootCid: string | null;
	rootAttempts: number;
	rootError: string | null;
	actorStatus: CopyStatus;
	actorUri: string | null;
	actorCid: string | null;
	actorAttempts: number;
	actorError: string | null;
	nextAttemptAt: string | null;
}

export interface AuditCopyTable {
	uri: string;
	repoDid: string;
	rkey: string;
	cid: string;
	record: string;
	syncedAt: string;
}

export interface SpaceWatchTable {
	spaceUri: string;
	spaceType: string;
	authorityDid: string;
	skey: string;
	spaceRev: string | null;
	registrationExpiresAt: string | null;
	/** Names this app's registration for the space's updates, and proves a host's notice comes from the host. */
	notifyToken: string;
	lastSyncedAt: string | null;
	lastError: string | null;
	createdAt: string;
}

export interface SyncedRepoTable {
	spaceUri: string;
	repoDid: string;
	pdsUrl: string;
	rev: string;
	ltHash: Uint8Array;
	commitHash: Uint8Array | null;
	lastSyncedAt: string;
	lastError: string | null;
}

export interface SyncRepoRetryTable {
	spaceUri: string;
	repoDid: string;
	attempts: number;
	nextAttemptAt: string;
	lastError: string;
}

export interface PendingProjectionTable {
	spaceUri: string;
	repoDid: string;
	collection: string;
	rkey: string;
	attempts: number;
	nextAttemptAt: string;
	lastError: string | null;
}

export interface SpaceRecordTable {
	spaceUri: string;
	repoDid: string;
	collection: string;
	rkey: string;
	cid: string;
	value: string;
	indexedAt: string;
}

export interface BookingThreadTable {
	spaceUri: string;
	skey: string;
	performerUri: string;
	promoterDid: string;
	status: string;
	title: string | null;
	showDate: string | null;
	createdAt: string;
	updatedAt: string;
	lastActivityAt: string;
}

export interface BookingParticipantTable {
	spaceUri: string;
	did: string;
	role: BookingRole;
}

export interface BookingEventTable {
	uri: string;
	spaceUri: string;
	authorDid: string;
	/** `unapplied` is a status record the thread's rules haven't allowed, so far. */
	kind: 'inquiry' | 'message' | 'status' | 'unapplied';
	record: string;
	createdAt: string;
}

export interface EpkRequestTable {
	uri: string;
	spaceUri: string;
	epkUri: string;
	requesterDid: string;
	message: string | null;
	/** What the press kit's rules said when the request came in: auto, review or none. */
	rule: string;
	status: 'pending' | 'approved' | 'declined' | 'withdrawn';
	createdAt: string;
	decidedAt: string | null;
	/**
	 * Set while the request's record isn't there to read: its decision synced first (cleared once the request syncs),
	 * or its asker deleted the root's copy after it was answered (the row stays, without its message).
	 */
	deletedAt: string | null;
}

export interface EpkGrantTable {
	spaceUri: string;
	subjectDid: string;
	uri: string;
	via: string;
	requestUri: string | null;
	createdAt: string;
}

export interface EpkDraftTable {
	uri: string;
	/** The performer's backstage. */
	spaceUri: string;
	repoDid: string;
	rkey: string;
	/** Whose draft it is: the repo's owner, or who the root wrote it for. */
	authorDid: string;
	/** The press kit it changes, or the key a new press kit gets. */
	epkRkey: string;
	cid: string;
	/** The draft record as JSON. */
	record: string;
	updatedAt: string;
	/**
	 * The key the root chose for the new press kit a draft without a base publishes, kept from before the first write so
	 * a publish that failed part way finishes under the same key.
	 */
	publishedRkey: string | null;
}

/** A performer's, party's or venue's space, from its listing status record. */
export interface SharedSpaceTable {
	spaceUri: string;
	kind: SpaceKind;
	listed: number;
	createdBy: string;
	createdAt: string;
}

export interface SpacePersonTable {
	spaceUri: string;
	did: string;
	role: string;
	/** The person's capabilities that the space's kind offers, as a JSON array in catalog order. */
	capabilities: string;
	hidden: number;
	via: string;
	addedBy: string | null;
	/** The invite, invite link or request they came in through. */
	source: string | null;
	createdAt: string;
	updatedAt: string;
}

/** Who a performer's space is for, from the root's `computer.localnetwork.performer` record in it. */
export interface PerformerTable {
	spaceUri: string;
	skey: string;
	kind: 'act' | 'dj';
	/** A DJ's; null for an act. */
	did: string | null;
	/** The whole record, as JSON. */
	record: string;
	/** Its `formerly`: the URIs that named it before it moved, as a JSON array. */
	formerly: string;
	cid: string;
	updatedAt: string;
}

/** A venue, from the root's venue record in its space. */
export interface VenueTable {
	spaceUri: string;
	skey: string;
	/** Its Foursquare place ID, unique among venues; null until someone adds it. */
	fsqPlaceId: string | null;
	/** Its OpenStreetMap element's type and id, unique among venues together; null until someone picks its place. */
	osmType: string | null;
	osmId: number | null;
	/** Not unique: two venues can share a name. */
	name: string;
	/** The name lowercased with its spaces collapsed, to find the same name typed another way. */
	nameKey: string;
	/** Its city, from its address. */
	locality: string | null;
	/** Its country code, from its address. */
	country: string;
	/** The whole record, as JSON. */
	record: string;
	cid: string;
	updatedAt: string;
}

/** Someone a venue blocked, from the root's block record in its public repo. */
export interface VenueBlockTable {
	uri: string;
	/** The venue's space. */
	venue: string;
	/** The blocked profile's record, or the act's or party's listing URI. */
	subject: string;
	createdAt: string;
}

/** A DJ a lineup names who has no profile yet, from the root's unclaimed record, searchable by name and by link. */
export interface UnclaimedDjTable {
	uri: string;
	rkey: string;
	name: string;
	/** The name in lower case with its spaces collapsed, which the lineup picker searches. */
	nameKey: string;
	/** Each link's linkKey, as a JSON array, so a later lineup finds them by any of their links. */
	linkKeys: string;
	/** The DJ's account once they claimed it, after which the picker leaves it out. */
	claimedBy: string | null;
	record: string;
	cid: string;
	updatedAt: string;
}

/** A venue's approval of an event, from the root's approval record in the venue's space. */
export interface VenueApprovalTable {
	spaceUri: string;
	rkey: string;
	eventUri: string;
	approvedBy: string;
	createdAt: string;
}

/** A party's event, from the root's event record in the party's space. */
export interface EventTable {
	uri: string;
	/** The party's space. */
	spaceUri: string;
	rkey: string;
	/** Null only on a draft, like startsAt. */
	venueSpace: string | null;
	startsAt: string | null;
	status: string;
	audience: string;
	/** Null while it's a draft. */
	publishedAt: string | null;
	/** The record, as JSON, without a private event's link token. */
	record: string;
	cid: string;
	updatedAt: string;
}

/** A party, from the root's party record in its space. */
export interface PartyTable {
	spaceUri: string;
	skey: string;
	name: string;
	/** Null while it's a draft. */
	publishedAt: string | null;
	/** The whole record, as JSON. */
	record: string;
	cid: string;
	updatedAt: string;
}

export interface SpaceInviteTable {
	spaceUri: string;
	did: string;
	role: string;
	/** A JSON array, as in space_person. */
	capabilities: string;
	invitedBy: string;
	message: string | null;
	createdAt: string;
	expiresAt: string | null;
}

export interface SpaceInviteLinkTable {
	spaceUri: string;
	rkey: string;
	tokenHash: string;
	role: string;
	/** A JSON array, as in space_person. */
	capabilities: string;
	createdBy: string;
	createdAt: string;
	expiresAt: string | null;
}

export interface SpaceJoinRequestTable {
	spaceUri: string;
	did: string;
	message: string | null;
	createdAt: string;
}

export interface GeocodeCacheTable {
	query: string;
	results: string;
	createdAt: string;
}

/** A place as Nominatim's lookup last gave it, with its tags, by its OpenStreetMap element. */
export interface OsmPlaceTable {
	osmType: string;
	osmId: number;
	/** The place (osm-places.ts's OsmPlace), as JSON. */
	place: string;
	fetchedAt: string;
}

/**
 * An OpenStreetMap place a search found for a venue that has none, for staff to confirm or dismiss
 * (services/venue-place-suggestions.ts). One row per venue and element, so a search run again adds nothing twice.
 */
export interface VenuePlaceSuggestionTable {
	spaceUri: string;
	osmType: string;
	osmId: number;
	name: string;
	street: string | null;
	locality: string | null;
	country: string;
	status: 'open' | 'dismissed';
	createdAt: string;
}

/** An item in someone's inbox (notifications/notifier.ts). */
export interface NotificationTable {
	id: string;
	recipientDid: string;
	/** A key of notifications/kinds.ts KINDS, or one a later version dropped. */
	kind: string;
	/** What notified them, like a record's URI, so each source reaches each person once. */
	dedupeKey: string;
	/** The thread, event or space it's about, whose page marks it read. */
	subjectUri: string;
	/** The site path it opens. */
	href: string;
	/** The kind's data as JSON, rendered into words when it's read. */
	data: string;
	occurredAt: string;
	createdAt: string;
	readAt: string | null;
}

/** Where the inbox also goes besides the site, for one person. No row means the channel is off. */
export interface NotificationChannelTable {
	did: string;
	channel: NotificationChannel;
	status: 'active' | 'paused';
	/** Why it's paused, which the settings page explains with what to do. */
	pausedReason: PausedReason | null;
	/** The email address their account's host shared, deleted with the row when they turn email off. */
	address: string | null;
	addressReadAt: string | null;
	/**
	 * Turns email off from the link in each email, without signing in. Kept as is rather than hashed, since every email
	 * carries it, and all it can do is turn email off.
	 */
	unsubscribeToken: string | null;
	/** JSON array of the NotificationTopics sent on. */
	topics: string;
	lastSentAt: string | null;
	createdAt: string;
	updatedAt: string;
	/** SHA-256 of the single-use link that confirms `address`, while it waits to be opened. */
	confirmTokenHash: string | null;
	/** SHA-256 of the lowercased address that link went to: it confirms only that one. */
	confirmAddressHash: string | null;
	confirmExpiresAt: string | null;
}

/** One inbox item on its way out by one channel (notifications/outbox.ts). */
export interface NotificationDeliveryTable {
	id: string;
	notificationId: string;
	did: string;
	channel: NotificationChannel;
	status: 'pending' | 'sending' | 'sent' | 'failed' | 'skipped';
	/** The items sent in one message, fixed once claimed so a retry sends the same message under the same key. */
	batchId: string | null;
	attempts: number;
	nextAttemptAt: string;
	lastError: string | null;
	providerId: string | null;
	sentAt: string | null;
	updatedAt: string;
}

export type RequestRow = Selectable<RequestTable>;

export type EpkRequestRow = Selectable<EpkRequestTable>;

export type AuditEntryRow = Selectable<AuditEntryTable>;

export type AccountRow = Selectable<AccountTable>;

export type BookingThreadRow = Selectable<BookingThreadTable>;

export type NotificationRow = Selectable<NotificationTable>;

export type NotificationChannelRow = Selectable<NotificationChannelTable>;
