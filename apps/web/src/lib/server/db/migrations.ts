import { type Kysely, type QueryExecutorProvider, sql } from 'kysely';
import { type Migration, type MigrationProvider, Migrator } from 'kysely/migration';
import { COLLECTION } from '#lib/nsid.ts';
import { currentJson, currentSpaceUri } from '../atproto/spaces';
import type { Database } from './schema';

const statements = (...items: string[]) => items;

const init = statements(
	`CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
	`CREATE TABLE account (
		did TEXT PRIMARY KEY,
		handle TEXT,
		display_name TEXT,
		avatar_url TEXT,
		pds_url TEXT,
		spaces_capable INTEGER NOT NULL DEFAULT 0,
		granted_scope TEXT,
		created_at TEXT NOT NULL,
		updated_at TEXT NOT NULL,
		last_login_at TEXT
	)`,
	`CREATE INDEX account_handle ON account (handle)`,
	`CREATE TABLE web_session (
		token_hash TEXT PRIMARY KEY,
		did TEXT NOT NULL,
		created_at TEXT NOT NULL,
		expires_at TEXT NOT NULL,
		user_agent TEXT
	)`,
	`CREATE INDEX web_session_did ON web_session (did)`,
	`CREATE TABLE oauth_state (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL)`,
	`CREATE TABLE oauth_session (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL)`,
	`CREATE TABLE project_details (
		project_uri TEXT PRIMARY KEY,
		uri TEXT NOT NULL,
		cid TEXT NOT NULL,
		details TEXT NOT NULL,
		updated_at TEXT NOT NULL
	)`,
	`CREATE TABLE request (
		uri TEXT PRIMARY KEY,
		cid TEXT NOT NULL,
		repo_did TEXT NOT NULL,
		requester_did TEXT NOT NULL,
		rkey TEXT NOT NULL,
		kind TEXT NOT NULL,
		project_uri TEXT,
		status TEXT NOT NULL,
		record TEXT NOT NULL,
		created_at TEXT NOT NULL,
		updated_at TEXT NOT NULL,
		decision_uri TEXT,
		decided_by TEXT,
		decided_at TEXT,
		decision_reason TEXT,
		result_project_uri TEXT
	)`,
	`CREATE INDEX request_status ON request (status, created_at)`,
	`CREATE INDEX request_requester ON request (requester_did, created_at)`,
	`CREATE INDEX request_project ON request (project_uri)`,
	`CREATE TABLE staff_role (
		did TEXT PRIMARY KEY,
		role TEXT NOT NULL,
		granted_by TEXT,
		note TEXT,
		uri TEXT,
		cid TEXT,
		created_at TEXT NOT NULL
	)`,
	`CREATE TABLE audit_entry (
		id TEXT PRIMARY KEY,
		seq INTEGER NOT NULL UNIQUE,
		actor_did TEXT NOT NULL,
		actor_role TEXT,
		action TEXT NOT NULL,
		subject TEXT,
		subject_kind TEXT,
		summary TEXT NOT NULL,
		changes TEXT,
		details TEXT,
		outcome TEXT NOT NULL,
		reason TEXT,
		via TEXT NOT NULL,
		created_at TEXT NOT NULL,
		prev_hash TEXT NOT NULL,
		hash TEXT NOT NULL,
		root_status TEXT NOT NULL,
		root_uri TEXT,
		root_cid TEXT,
		root_attempts INTEGER NOT NULL DEFAULT 0,
		root_error TEXT,
		actor_status TEXT NOT NULL,
		actor_uri TEXT,
		actor_cid TEXT,
		actor_attempts INTEGER NOT NULL DEFAULT 0,
		actor_error TEXT,
		next_attempt_at TEXT
	)`,
	`CREATE INDEX audit_entry_actor ON audit_entry (actor_did, seq)`,
	`CREATE INDEX audit_entry_action ON audit_entry (action, seq)`,
	`CREATE INDEX audit_entry_subject ON audit_entry (subject)`,
	`CREATE INDEX audit_entry_pending ON audit_entry (next_attempt_at) WHERE next_attempt_at IS NOT NULL`,
	`CREATE TABLE audit_copy (
		uri TEXT PRIMARY KEY,
		repo_did TEXT NOT NULL,
		rkey TEXT NOT NULL,
		cid TEXT NOT NULL,
		record TEXT NOT NULL,
		synced_at TEXT NOT NULL
	)`,
	`CREATE INDEX audit_copy_rkey ON audit_copy (rkey)`,
	`CREATE TABLE space_watch (
		space_uri TEXT PRIMARY KEY,
		space_type TEXT NOT NULL,
		authority_did TEXT NOT NULL,
		skey TEXT NOT NULL,
		space_rev TEXT,
		registration_expires_at TEXT,
		last_synced_at TEXT,
		last_error TEXT,
		created_at TEXT NOT NULL
	)`,
	`CREATE TABLE synced_repo (
		space_uri TEXT NOT NULL,
		repo_did TEXT NOT NULL,
		pds_url TEXT NOT NULL,
		rev TEXT NOT NULL,
		lt_hash BLOB NOT NULL,
		commit_hash BLOB,
		last_synced_at TEXT NOT NULL,
		last_error TEXT,
		PRIMARY KEY (space_uri, repo_did)
	)`,
	`CREATE TABLE space_record (
		space_uri TEXT NOT NULL,
		repo_did TEXT NOT NULL,
		collection TEXT NOT NULL,
		rkey TEXT NOT NULL,
		cid TEXT NOT NULL,
		value TEXT NOT NULL,
		indexed_at TEXT NOT NULL,
		PRIMARY KEY (space_uri, repo_did, collection, rkey)
	)`,
	`CREATE TABLE booking_thread (
		space_uri TEXT PRIMARY KEY,
		skey TEXT NOT NULL,
		project_uri TEXT NOT NULL,
		promoter_did TEXT NOT NULL,
		status TEXT NOT NULL,
		title TEXT,
		show_date TEXT,
		created_at TEXT NOT NULL,
		updated_at TEXT NOT NULL,
		last_activity_at TEXT NOT NULL
	)`,
	`CREATE INDEX booking_thread_project ON booking_thread (project_uri)`,
	`CREATE TABLE booking_participant (
		space_uri TEXT NOT NULL REFERENCES booking_thread (space_uri) ON DELETE CASCADE,
		did TEXT NOT NULL,
		role TEXT NOT NULL,
		PRIMARY KEY (space_uri, did)
	)`,
	`CREATE INDEX booking_participant_did ON booking_participant (did)`,
	`CREATE TABLE booking_event (
		uri TEXT PRIMARY KEY,
		space_uri TEXT NOT NULL,
		author_did TEXT NOT NULL,
		kind TEXT NOT NULL,
		record TEXT NOT NULL,
		created_at TEXT NOT NULL
	)`,
	`CREATE INDEX booking_event_space ON booking_event (space_uri, created_at)`,
	`CREATE TABLE geocode_cache (query TEXT PRIMARY KEY, results TEXT NOT NULL, created_at TEXT NOT NULL)`
);

/** Press kit access: requests people make and grants owners write, as both sides' PDSes hold them. */
const epk = statements(
	`CREATE TABLE epk_request (
		uri TEXT PRIMARY KEY,
		space_uri TEXT NOT NULL,
		epk_uri TEXT NOT NULL,
		requester_did TEXT NOT NULL,
		role TEXT,
		message TEXT,
		rule TEXT NOT NULL,
		status TEXT NOT NULL,
		created_at TEXT NOT NULL,
		decided_at TEXT
	)`,
	`CREATE INDEX epk_request_space ON epk_request (space_uri, status)`,
	`CREATE INDEX epk_request_requester ON epk_request (requester_did, space_uri)`,
	`CREATE TABLE epk_grant (
		space_uri TEXT NOT NULL,
		subject_did TEXT NOT NULL,
		uri TEXT NOT NULL,
		via TEXT NOT NULL,
		request_uri TEXT,
		created_at TEXT NOT NULL,
		PRIMARY KEY (space_uri, subject_did)
	)`
);

/** Press kit drafts in projects' backstages, from the managers' repos (or the root's, on their behalf). */
const epkDrafts = statements(
	`CREATE TABLE epk_draft (
		uri TEXT PRIMARY KEY,
		space_uri TEXT NOT NULL,
		repo_did TEXT NOT NULL,
		rkey TEXT NOT NULL,
		author_did TEXT NOT NULL,
		epk_rkey TEXT NOT NULL,
		cid TEXT NOT NULL,
		record TEXT NOT NULL,
		updated_at TEXT NOT NULL,
		published_rkey TEXT
	)`,
	`CREATE INDEX epk_draft_space ON epk_draft (space_uri, epk_rkey)`
);

/**
 * Performers', parties' and venues' spaces and their people, invites, invite links and requests to join, all from the
 * records the root writes into each space.
 */
const sharedSpaces = statements(
	`CREATE TABLE shared_space (
		space_uri TEXT PRIMARY KEY,
		kind TEXT NOT NULL,
		listed INTEGER NOT NULL,
		created_by TEXT NOT NULL,
		created_at TEXT NOT NULL
	)`,
	`CREATE TABLE space_person (
		space_uri TEXT NOT NULL,
		did TEXT NOT NULL,
		role TEXT NOT NULL,
		capabilities TEXT NOT NULL,
		hidden INTEGER NOT NULL,
		via TEXT NOT NULL,
		added_by TEXT,
		source TEXT,
		created_at TEXT NOT NULL,
		updated_at TEXT NOT NULL,
		PRIMARY KEY (space_uri, did)
	)`,
	`CREATE INDEX space_person_did ON space_person (did)`,
	`CREATE TABLE space_invite (
		space_uri TEXT NOT NULL,
		did TEXT NOT NULL,
		role TEXT NOT NULL,
		capabilities TEXT NOT NULL,
		invited_by TEXT NOT NULL,
		message TEXT,
		created_at TEXT NOT NULL,
		expires_at TEXT,
		PRIMARY KEY (space_uri, did)
	)`,
	`CREATE INDEX space_invite_did ON space_invite (did)`,
	`CREATE TABLE space_invite_link (
		space_uri TEXT NOT NULL,
		rkey TEXT NOT NULL,
		token_hash TEXT NOT NULL UNIQUE,
		role TEXT NOT NULL,
		capabilities TEXT NOT NULL,
		created_by TEXT NOT NULL,
		created_at TEXT NOT NULL,
		expires_at TEXT,
		PRIMARY KEY (space_uri, rkey)
	)`,
	`CREATE TABLE space_join_request (
		space_uri TEXT NOT NULL,
		did TEXT NOT NULL,
		message TEXT,
		created_at TEXT NOT NULL,
		PRIMARY KEY (space_uri, did)
	)`
);

/**
 * People's inboxes (notifications/notifier.ts), which nothing on the network holds a copy of; how each person wants
 * them sent on by email or DM (notifications/channels.ts); and the outbox of what's waiting to go
 * (notifications/outbox.ts).
 */
const inbox = statements(
	`CREATE TABLE notification (
		id TEXT PRIMARY KEY,
		recipient_did TEXT NOT NULL,
		kind TEXT NOT NULL,
		dedupe_key TEXT NOT NULL,
		subject_uri TEXT NOT NULL,
		href TEXT NOT NULL,
		data TEXT NOT NULL,
		occurred_at TEXT NOT NULL,
		created_at TEXT NOT NULL,
		read_at TEXT,
		UNIQUE (recipient_did, dedupe_key)
	)`,
	`CREATE INDEX notification_recipient ON notification (recipient_did, occurred_at DESC, id DESC)`,
	// The unread badge counts these on every dashboard page.
	`CREATE INDEX notification_unread ON notification (recipient_did) WHERE read_at IS NULL`,
	`CREATE TABLE notification_channel (
		did TEXT NOT NULL,
		channel TEXT NOT NULL,
		status TEXT NOT NULL,
		paused_reason TEXT,
		address TEXT,
		address_read_at TEXT,
		unsubscribe_token TEXT UNIQUE,
		topics TEXT NOT NULL,
		last_sent_at TEXT,
		created_at TEXT NOT NULL,
		updated_at TEXT NOT NULL,
		confirm_token_hash TEXT,
		confirm_address_hash TEXT,
		confirm_expires_at TEXT,
		PRIMARY KEY (did, channel)
	)`,
	`CREATE TABLE notification_delivery (
		id TEXT PRIMARY KEY,
		notification_id TEXT NOT NULL REFERENCES notification (id) ON DELETE CASCADE,
		did TEXT NOT NULL,
		channel TEXT NOT NULL,
		status TEXT NOT NULL,
		batch_id TEXT,
		attempts INTEGER NOT NULL DEFAULT 0,
		next_attempt_at TEXT NOT NULL,
		last_error TEXT,
		provider_id TEXT,
		sent_at TEXT,
		updated_at TEXT NOT NULL,
		UNIQUE (notification_id, channel)
	)`,
	`CREATE INDEX notification_delivery_due ON notification_delivery (status, next_attempt_at)`
);

/** Receipts of press kit views, which their project's managers can delete and which expire. */
const epkViews = statements(
	`CREATE TABLE epk_view (
		id TEXT PRIMARY KEY,
		epk_uri TEXT NOT NULL,
		epk_title TEXT NOT NULL,
		project_uri TEXT NOT NULL,
		viewer_did TEXT NOT NULL,
		salt TEXT NOT NULL,
		created_at TEXT NOT NULL
	)`,
	`CREATE INDEX epk_view_project ON epk_view (project_uri, created_at)`,
	`CREATE INDEX epk_view_viewer ON epk_view (epk_uri, viewer_did, created_at)`,
	`CREATE INDEX epk_view_created ON epk_view (created_at)`
);

/**
 * The columns that hold a space's or a space record's URI. Left as they are: `space_record.value` and what the audit
 * log says (`audit_entry.subject` and `details`, `audit_copy.record`), which a CID or the entry's hash covers.
 */
const SPACE_URI_COLUMNS = {
	audit_copy: ['uri'],
	audit_entry: ['root_uri', 'actor_uri'],
	booking_event: ['uri', 'space_uri'],
	booking_participant: ['space_uri'],
	booking_thread: ['space_uri'],
	epk_draft: ['uri', 'space_uri'],
	epk_grant: ['space_uri', 'uri', 'request_uri'],
	epk_request: ['uri', 'space_uri'],
	event: ['uri', 'space_uri', 'venue_space'],
	feature_flag: ['uri'],
	flag_group: ['uri'],
	notification: ['dedupe_key', 'subject_uri'],
	party: ['space_uri'],
	pending_projection: ['space_uri'],
	performer: ['space_uri'],
	project_details: ['uri'],
	request: ['uri', 'subject_uri', 'decision_uri'],
	shared_space: ['space_uri'],
	space_invite: ['space_uri'],
	space_invite_link: ['space_uri'],
	space_join_request: ['space_uri'],
	space_person: ['space_uri', 'source'],
	space_record: ['space_uri'],
	space_watch: ['space_uri'],
	staff_role: ['uri'],
	sync_repo_retry: ['space_uri'],
	synced_repo: ['space_uri'],
	venue: ['space_uri'],
	venue_approval: ['space_uri', 'event_uri'],
	venue_block: ['venue']
};

/** The JSON columns whose records or data can hold one. */
const SPACE_URI_JSON_COLUMNS = {
	booking_event: ['record'],
	epk_draft: ['record'],
	event: ['record'],
	notification: ['data'],
	party: ['record'],
	performer: ['record'],
	request: ['record'],
	venue: ['record']
};

const DIGEST_KEY = 'listing_digest:';

/** Rewrites `column`'s values that hold a space URI as the alpha wrote it, and no others. */
async function rewriteColumn(
	db: QueryExecutorProvider,
	table: string,
	column: string,
	rewrite: (value: string) => string
): Promise<void> {
	const name = sql.ref(column);

	const { rows } = await sql<{ value: string }>`
		SELECT DISTINCT ${name} AS value FROM ${sql.table(table)} WHERE ${name} LIKE '%at://did:%/space/%'
	`.execute(db);

	for (const { value } of rows)
		await sql`UPDATE ${sql.table(table)} SET ${name} = ${rewrite(value)} WHERE ${name} = ${value}`.execute(db);
}

export const migrations = {
	'001_init': {
		async up(db) {
			for (const statement of init) await sql.raw(statement).execute(db);
		}
	},
	'002_epk': {
		async up(db) {
			for (const statement of epk) await sql.raw(statement).execute(db);
		}
	},
	// Whether the last sign-in's grant covers shows and follows; null for sign-ins from before the app asked.
	'003_public_writes': {
		async up(db) {
			await sql.raw('ALTER TABLE account ADD COLUMN public_writes INTEGER').execute(db);
		}
	},
	'004_epk_drafts': {
		async up(db) {
			for (const statement of epkDrafts) await sql.raw(statement).execute(db);
		}
	},
	// The set script's re-read version now sits under a key per collection (happyview/refresh.ts).
	'005_refresh_keys': {
		async up(db) {
			await sql.raw("DELETE FROM kv WHERE key = 'happyview_set_script_refreshed'").execute(db);
		}
	},
	'006_shared_spaces': {
		async up(db) {
			for (const statement of sharedSpaces) await sql.raw(statement).execute(db);
		}
	},
	'007_inbox': {
		async up(db) {
			for (const statement of inbox) await sql.raw(statement).execute(db);
		}
	},
	'008_epk_views': {
		async up(db) {
			for (const statement of epkViews) await sql.raw(statement).execute(db);
		}
	},
	// What a list request asks staff to list, so a profile's requests are found without reading every record.
	'009_listing_requests': {
		async up(db) {
			await sql.raw('ALTER TABLE request ADD COLUMN subject_uri TEXT').execute(db);
			await sql.raw('CREATE INDEX request_subject ON request (subject_uri)').execute(db);
		}
	},
	// When the root's record of a decided request was deleted for its requester, whose row stays without its content.
	'010_deleted_requests': {
		async up(db) {
			await sql.raw('ALTER TABLE request ADD COLUMN deleted_at TEXT').execute(db);
			await sql.raw('ALTER TABLE epk_request ADD COLUMN deleted_at TEXT').execute(db);
		}
	},
	// A repo that failed to sync, which listRepos won't list again once the space's cursor passes it.
	'011_sync_repo_retry': {
		async up(db) {
			await sql
				.raw(
					`CREATE TABLE sync_repo_retry (
						space_uri TEXT NOT NULL,
						repo_did TEXT NOT NULL,
						attempts INTEGER NOT NULL,
						next_attempt_at TEXT NOT NULL,
						last_error TEXT NOT NULL,
						PRIMARY KEY (space_uri, repo_did)
					)`
				)
				.execute(db);
		}
	},
	// Feature flags and their groups, from the staff space, and the grants that let a moderator manage them.
	'012_feature_flags': {
		async up(db) {
			await sql.raw('ALTER TABLE staff_role ADD COLUMN grants TEXT').execute(db);
			await sql
				.raw(
					`CREATE TABLE feature_flag (
						key TEXT PRIMARY KEY,
						everyone INTEGER NOT NULL,
						percentage INTEGER NOT NULL,
						group_rkeys TEXT NOT NULL,
						dids TEXT NOT NULL,
						uri TEXT NOT NULL,
						updated_by TEXT NOT NULL,
						updated_at TEXT NOT NULL
					)`
				)
				.execute(db);
			await sql
				.raw(
					`CREATE TABLE flag_group (
						rkey TEXT PRIMARY KEY,
						name TEXT NOT NULL,
						description TEXT,
						members TEXT NOT NULL,
						uri TEXT NOT NULL,
						created_at TEXT NOT NULL,
						updated_by TEXT NOT NULL,
						updated_at TEXT NOT NULL
					)`
				)
				.execute(db);
		}
	},
	// A synced record stored but not yet projected. Before this table a failed projection was lost, so the insert queues
	// the stored records of the kinds that need the directory to project, when their table has no row for them.
	'013_pending_projection': {
		async up(db) {
			await sql
				.raw(
					`CREATE TABLE pending_projection (
						space_uri TEXT NOT NULL,
						repo_did TEXT NOT NULL,
						collection TEXT NOT NULL,
						rkey TEXT NOT NULL,
						attempts INTEGER NOT NULL,
						next_attempt_at TEXT NOT NULL,
						last_error TEXT,
						PRIMARY KEY (space_uri, repo_did, collection, rkey)
					)`
				)
				.execute(db);
			await sql`
				INSERT INTO pending_projection (space_uri, repo_did, collection, rkey, attempts, next_attempt_at)
				SELECT space_uri, repo_did, collection, rkey, 0, ${new Date().toISOString()}
				FROM (SELECT *, space_uri || '/' || repo_did || '/' || collection || '/' || rkey AS uri FROM space_record)
				WHERE (
					collection IN (${COLLECTION.bookingInquiry}, ${COLLECTION.bookingMessage}, ${COLLECTION.bookingStatus})
					AND uri NOT IN (SELECT uri FROM booking_event)
				) OR (collection = ${COLLECTION.epkRequest} AND uri NOT IN (SELECT uri FROM epk_request))
				OR (collection = ${COLLECTION.epkGrant} AND uri NOT IN (SELECT uri FROM epk_grant))
			`.execute(db);
		}
	},
	// Flags gained an off switch that keeps their gates. Records from before it don't say, and are on.
	'014_feature_flag_enabled': {
		async up(db) {
			await sql.raw('ALTER TABLE feature_flag ADD COLUMN enabled INTEGER NOT NULL DEFAULT 1').execute(db);
		}
	},
	// Who each performer's space is for, from the root's performer record in it.
	'015_performers': {
		async up(db) {
			await sql
				.raw(
					`CREATE TABLE performer (
						space_uri TEXT PRIMARY KEY,
						skey TEXT NOT NULL,
						kind TEXT NOT NULL,
						slug TEXT UNIQUE,
						did TEXT,
						record TEXT NOT NULL,
						formerly TEXT NOT NULL,
						cid TEXT NOT NULL,
						updated_at TEXT NOT NULL
					)`
				)
				.execute(db);
			await sql.raw('CREATE INDEX performer_skey ON performer (skey)').execute(db);
			await sql.raw('CREATE INDEX performer_did ON performer (did)').execute(db);
		}
	},
	'016_venues': {
		async up(db) {
			await sql
				.raw(
					`CREATE TABLE venue (
						space_uri TEXT PRIMARY KEY,
						skey TEXT NOT NULL,
						fsq_place_id TEXT UNIQUE,
						name TEXT NOT NULL,
						name_key TEXT NOT NULL,
						locality TEXT,
						country TEXT NOT NULL,
						record TEXT NOT NULL,
						cid TEXT NOT NULL,
						updated_at TEXT NOT NULL
					)`
				)
				.execute(db);
			await sql.raw('CREATE INDEX venue_skey ON venue (skey)').execute(db);
			// Adding a venue no other has the Foursquare place of looks for the same name in the same city.
			await sql.raw('CREATE INDEX venue_name_city ON venue (name_key, locality, country)').execute(db);
		}
	},
	'017_venue_blocks': {
		async up(db) {
			await sql
				.raw(
					`CREATE TABLE venue_block (
						uri TEXT PRIMARY KEY,
						venue TEXT NOT NULL,
						subject TEXT NOT NULL,
						created_at TEXT NOT NULL
					)`
				)
				.execute(db);
			await sql.raw('CREATE INDEX venue_block_venue_subject ON venue_block (venue, subject)').execute(db);
		}
	},
	// Requests stopped naming a role the asker picked for themself; the access page shows their profile instead.
	'018_epk_request_without_role': {
		async up(db) {
			await sql.raw('ALTER TABLE epk_request DROP COLUMN role').execute(db);
		}
	},
	// Space hosts send a watched space's updates with the token the syncer registered them under.
	'019_space_notify_token': {
		async up(db) {
			await sql.raw(`ALTER TABLE space_watch ADD COLUMN notify_token TEXT NOT NULL DEFAULT ''`).execute(db);
			await sql.raw('UPDATE space_watch SET notify_token = hex(randomblob(32))').execute(db);
		}
	},
	'020_parties': {
		async up(db) {
			await sql
				.raw(
					`CREATE TABLE party (
						space_uri TEXT PRIMARY KEY,
						skey TEXT NOT NULL,
						name TEXT NOT NULL,
						published_at TEXT,
						record TEXT NOT NULL,
						cid TEXT NOT NULL,
						updated_at TEXT NOT NULL
					)`
				)
				.execute(db);
			await sql.raw('CREATE INDEX party_skey ON party (skey)').execute(db);
		}
	},
	'021_events': {
		async up(db) {
			await sql
				.raw(
					`CREATE TABLE event (
						uri TEXT PRIMARY KEY,
						space_uri TEXT NOT NULL,
						rkey TEXT NOT NULL,
						venue_space TEXT,
						starts_at TEXT,
						status TEXT NOT NULL,
						audience TEXT NOT NULL,
						published_at TEXT,
						record TEXT NOT NULL,
						cid TEXT NOT NULL,
						updated_at TEXT NOT NULL
					)`
				)
				.execute(db);
			await sql.raw('CREATE INDEX event_space ON event (space_uri)').execute(db);
			await sql.raw('CREATE INDEX event_venue ON event (venue_space, starts_at)').execute(db);
			await sql
				.raw(
					`CREATE TABLE venue_approval (
						space_uri TEXT NOT NULL,
						rkey TEXT NOT NULL,
						event_uri TEXT NOT NULL,
						approved_by TEXT NOT NULL,
						created_at TEXT NOT NULL,
						PRIMARY KEY (space_uri, rkey)
					)`
				)
				.execute(db);
			await sql.raw('CREATE INDEX venue_approval_event ON venue_approval (event_uri)').execute(db);
		}
	},
	// Names and avatars come from profile records through HappyView; these were only ever written null.
	'022_account_without_profile': {
		async up(db) {
			await sql.raw('ALTER TABLE account DROP COLUMN display_name').execute(db);
			await sql.raw('ALTER TABLE account DROP COLUMN avatar_url').execute(db);
		}
	},
	// Signed-out visitors became a flag's own setting. Records from before it don't say, which FlagService reads.
	'023_feature_flag_signed_out': {
		async up(db) {
			await sql.raw('ALTER TABLE feature_flag ADD COLUMN signed_out INTEGER').execute(db);
		}
	},
	// Space URIs moved from `at://<did>/space/<type>/<key>` to `at:space/<did>/<type>/<key>`. Only touches the old form, so
	// running it again changes nothing.
	'024_space_uris': {
		async up(db) {
			// A thread's participants name it, so each is rewritten before the check of one by the other.
			await db.transaction().execute(async (trx) => {
				await sql`PRAGMA defer_foreign_keys = ON`.execute(trx);

				for (const [table, columns] of Object.entries(SPACE_URI_COLUMNS))
					for (const column of columns) await rewriteColumn(trx, table, column, currentSpaceUri);

				for (const [table, columns] of Object.entries(SPACE_URI_JSON_COLUMNS))
					for (const column of columns) await rewriteColumn(trx, table, column, currentJson);

				await rewriteColumn(trx, 'kv', 'key', (key) =>
					key.startsWith(DIGEST_KEY) ? DIGEST_KEY + currentSpaceUri(key.slice(DIGEST_KEY.length)) : key
				);
			});
		}
	},
	// Acts go by their space's key and their names repeat (ADR 0016), so the performer table loses its unique slug.
	// SQLite can't drop a UNIQUE column, so the table is built again without it.
	'025_performer_without_slug': {
		async up(db) {
			await sql
				.raw(
					`CREATE TABLE performer_next (
						space_uri TEXT PRIMARY KEY,
						skey TEXT NOT NULL,
						kind TEXT NOT NULL,
						did TEXT,
						record TEXT NOT NULL,
						formerly TEXT NOT NULL,
						cid TEXT NOT NULL,
						updated_at TEXT NOT NULL
					)`
				)
				.execute(db);
			await sql
				.raw(
					`INSERT INTO performer_next (space_uri, skey, kind, did, record, formerly, cid, updated_at)
					SELECT space_uri, skey, kind, did, record, formerly, cid, updated_at FROM performer`
				)
				.execute(db);
			await sql.raw('DROP TABLE performer').execute(db);
			await sql.raw('ALTER TABLE performer_next RENAME TO performer').execute(db);
			await sql.raw('CREATE INDEX performer_skey ON performer (skey)').execute(db);
			await sql.raw('CREATE INDEX performer_did ON performer (did)').execute(db);
		}
	},
	// DJs a lineup names who aren't on the site yet, from the root's performer.unclaimed records, for the lineup picker.
	'026_unclaimed_djs': {
		async up(db) {
			await sql
				.raw(
					`CREATE TABLE unclaimed_dj (
						uri TEXT PRIMARY KEY,
						rkey TEXT NOT NULL UNIQUE,
						name TEXT NOT NULL,
						name_key TEXT NOT NULL,
						link_keys TEXT NOT NULL,
						claimed_by TEXT,
						record TEXT NOT NULL,
						cid TEXT NOT NULL,
						updated_at TEXT NOT NULL
					)`
				)
				.execute(db);
			await sql.raw('CREATE INDEX unclaimed_dj_name ON unclaimed_dj (name_key)').execute(db);
		}
	},
	// Performers replace projects (pre-launch, so nothing is kept): their booking details move to each performer's own
	// space, requests no longer name them, and threads and press kit views name the performer.
	'027_no_projects': {
		async up(db) {
			for (const statement of [
				'DROP TABLE project_details',
				'DROP INDEX request_project',
				'ALTER TABLE request DROP COLUMN project_uri',
				'ALTER TABLE request DROP COLUMN result_project_uri',
				'DROP INDEX booking_thread_project',
				'ALTER TABLE booking_thread RENAME COLUMN project_uri TO performer_uri',
				'CREATE INDEX booking_thread_performer ON booking_thread (performer_uri)',
				'DROP INDEX epk_view_project',
				'ALTER TABLE epk_view RENAME COLUMN project_uri TO performer_uri',
				'CREATE INDEX epk_view_performer ON epk_view (performer_uri, created_at)'
			])
				await sql.raw(statement).execute(db);
		}
	},
	'028_venue_osm': {
		async up(db) {
			for (const statement of [
				'ALTER TABLE venue ADD COLUMN osm_type TEXT',
				'ALTER TABLE venue ADD COLUMN osm_id INTEGER',
				// One venue per OpenStreetMap element, as fsq_place_id is one per Foursquare place.
				'CREATE UNIQUE INDEX venue_osm ON venue (osm_type, osm_id)',
				'CREATE TABLE osm_place (osm_type TEXT NOT NULL, osm_id INTEGER NOT NULL, place TEXT NOT NULL, fetched_at TEXT NOT NULL, PRIMARY KEY (osm_type, osm_id))'
			])
				await sql.raw(statement).execute(db);
		}
	},
	// OpenStreetMap places a search found for venues with none, for staff to confirm or dismiss. Keyed by venue and
	// element, so a search run again adds nothing twice and a dismissed one stays dismissed.
	'029_venue_place_suggestion': {
		async up(db) {
			await sql
				.raw(
					`CREATE TABLE venue_place_suggestion (
						space_uri TEXT NOT NULL,
						osm_type TEXT NOT NULL,
						osm_id INTEGER NOT NULL,
						name TEXT NOT NULL,
						street TEXT,
						locality TEXT,
						country TEXT NOT NULL,
						status TEXT NOT NULL,
						created_at TEXT NOT NULL,
						PRIMARY KEY (space_uri, osm_type, osm_id)
					)`
				)
				.execute(db);
		}
	},
	// Press kit view receipts are gone (pre-launch, so nothing is kept).
	'030_no_epk_views': {
		async up(db) {
			await sql.raw('DROP TABLE epk_view').execute(db);
		}
	},
	// What an admin lets a moderator do is a permission now, in the staff.role record and here.
	'031_staff_permissions': {
		async up(db) {
			await sql.raw('ALTER TABLE staff_role RENAME COLUMN grants TO permissions').execute(db);
		}
	},
	// A private event's link token is read from its record in the party's space, only to check a link, so no row keeps a
	// copy (pre-launch, so the rows are rewritten in place).
	'032_event_without_link_token': {
		async up(db) {
			await sql.raw(`UPDATE event SET record = json_remove(record, '$.linkToken')`).execute(db);
		}
	},
	// A party's events and a venue's approvals are read from their spaces, and listed from the root's calendar copies, so
	// nothing keeps them here (pre-launch, so nothing is kept).
	'033_no_events': {
		async up(db) {
			await sql.raw('DROP TABLE event').execute(db);
			await sql.raw('DROP TABLE venue_approval').execute(db);
		}
	},
	// Groups that granted Local Network a shared session (ADR 0022).
	'034_group_session': {
		async up(db) {
			await sql
				.raw(
					`CREATE TABLE group_session (
						did TEXT PRIMARY KEY,
						kind TEXT NOT NULL,
						granted_scope TEXT NOT NULL,
						created_at TEXT NOT NULL,
						updated_at TEXT NOT NULL,
						ended_at TEXT
					)`
				)
				.execute(db);
		}
	},
	// Group spaces registered for their host's notices, and each writer's last revision read from one (ADR 0022).
	'035_group_space_notify': {
		async up(db) {
			await sql
				.raw(
					`CREATE TABLE group_space (
						space_uri TEXT PRIMARY KEY,
						notify_token TEXT NOT NULL,
						created_at TEXT NOT NULL
					)`
				)
				.execute(db);

			await sql
				.raw(
					`CREATE TABLE group_space_cursor (
						space_uri TEXT NOT NULL REFERENCES group_space (space_uri) ON DELETE CASCADE,
						repo_did TEXT NOT NULL,
						rev TEXT NOT NULL,
						PRIMARY KEY (space_uri, repo_did)
					)`
				)
				.execute(db);
		}
	},
	// Audit copies sent while the app still named the audit space as the alpha did (before 024_space_uris) were refused
	// as "Invalid space-ref" until they ran out of tries. The space is named as hosts take it now, and nothing a copy holds
	// was at fault, so those copies start over and the next retry round sends them.
	'036_audit_space_ref_retry': {
		async up(db) {
			const refused = 'Invalid space-ref (got "at://%/space/%';
			const now = new Date().toISOString();

			for (const copy of ['root', 'actor']) {
				const status = sql.ref(`${copy}_status`);
				const error = sql.ref(`${copy}_error`);

				await sql`
					UPDATE audit_entry
					SET ${status} = 'pending', ${sql.ref(`${copy}_attempts`)} = 0, ${error} = NULL,
						next_attempt_at = MIN(COALESCE(next_attempt_at, ${now}), ${now})
					WHERE ${status} = 'failed' AND ${error} LIKE ${refused}
				`.execute(db);
			}
		}
	}
} satisfies Record<string, Migration>;

class StaticProvider implements MigrationProvider {
	async getMigrations() {
		return migrations;
	}
}

export async function migrateToLatest(db: Kysely<Database>): Promise<void> {
	const migrator = new Migrator({ db, provider: new StaticProvider() });
	const { error, results } = await migrator.migrateToLatest();
	const failed = results?.find((result) => result.status === 'Error');

	if (error || failed) {
		throw new Error(`Database migration failed${failed ? ` at ${failed.migrationName}` : ''}`, {
			cause: error
		});
	}
}
