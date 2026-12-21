import { CamelCasePlugin, type Insertable, Kysely, sql, SqliteDialect } from 'kysely';
import { Migrator } from 'kysely/migration';
import { afterEach, describe, expect, it } from 'vitest';
import { COLLECTION } from '#lib/nsid.ts';
import { writtenAs } from '../atproto/spaces';
import { type Db, nowIso, openDatabase, parseJson } from './index';
import { migrateToLatest, migrations } from './migrations';
import { type Database, SERVER_ONLY_COLUMNS, TABLE_SOURCE } from './schema';
import { NodeSqliteDatabase } from './sqlite';

describe('database', () => {
	let db: Db | undefined;
	afterEach(async () => {
		await db?.destroy();
		db = undefined;
	});

	it('names the migration that failed', async () => {
		db = new Kysely<Database>({
			dialect: new SqliteDialect({ database: new NodeSqliteDatabase(':memory:') }),
			plugins: [new CamelCasePlugin()]
		});
		await sql`CREATE TABLE kv (key TEXT)`.execute(db);

		await expect(migrateToLatest(db)).rejects.toThrow(/^Database migration failed at 001_init$/);
	});

	it('fails without naming a migration when the database ran one this app does not have', async () => {
		db = await openDatabase(':memory:');
		await sql`INSERT INTO kysely_migration (name, timestamp) VALUES ('999_from_a_newer_app', ${nowIso()})`.execute(db);

		await expect(migrateToLatest(db)).rejects.toThrow(/^Database migration failed$/);
	});

	it('migrates and round-trips rows through node:sqlite', async () => {
		db = await openDatabase(':memory:');
		await db.insertInto('kv').values({ key: 'a', value: 'b' }).execute();
		const row = await db.selectFrom('kv').selectAll().where('key', '=', 'a').executeTakeFirstOrThrow();
		expect(row).toEqual({ key: 'a', value: 'b' });
	});

	it('queues stored records a failed projection left out of their tables, once', async () => {
		db = await openDatabase(':memory:');
		const space = 'at:space/did:plc:root/computer.localnetwork.space.booking/gig';

		const stored = (collection: string, rkey: string) => ({
			spaceUri: space,
			repoDid: 'did:plc:a',
			collection,
			rkey,
			cid: 'bafy',
			value: '{}',
			indexedAt: nowIso()
		});

		await db
			.insertInto('spaceRecord')
			.values([
				stored(COLLECTION.bookingInquiry, 'lost'),
				stored(COLLECTION.bookingInquiry, 'indexed'),
				stored(COLLECTION.epkRequest, 'lost'),
				stored(COLLECTION.epkGrant, 'lost'),
				stored(COLLECTION.person, 'other')
			])
			.execute();
		await db
			.insertInto('bookingEvent')
			.values({
				uri: `${space}/did:plc:a/${COLLECTION.bookingInquiry}/indexed`,
				spaceUri: space,
				authorDid: 'did:plc:a',
				kind: 'inquiry',
				record: '{}',
				createdAt: nowIso()
			})
			.execute();

		// Run on its own, as the migrator can't run it again once later migrations have.
		await sql`DROP TABLE pending_projection`.execute(db);
		await migrations['013_pending_projection'].up(db);

		const queued = await db.selectFrom('pendingProjection').selectAll().orderBy('collection').execute();
		expect(queued.map(({ collection, rkey }) => [collection, rkey])).toEqual([
			[COLLECTION.bookingInquiry, 'lost'],
			[COLLECTION.epkGrant, 'lost'],
			[COLLECTION.epkRequest, 'lost']
		]);
	});

	// Backups keep what a re-sync can't bring back, so every table has to say which it is.
	it('marks every table rebuilt or server-only, and names only columns that exist', async () => {
		db = await openDatabase(':memory:');

		const camel = (name: string) => name.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase());
		const snake = (name: string) => name.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);

		const columns = async (table: string) =>
			(await sql<{ name: string }>`PRAGMA table_info(${sql.raw(snake(table))})`.execute(db!)).rows.map(
				({ name }) => name
			);

		const tables = await sql<{ name: string }>`
			SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT GLOB 'sqlite_*' AND name NOT GLOB 'kysely_*'
		`.execute(db);

		expect(tables.rows.map(({ name }) => camel(name)).toSorted()).toEqual(Object.keys(TABLE_SOURCE).toSorted());

		for (const [table, named] of Object.entries(SERVER_ONLY_COLUMNS))
			expect(await columns(table)).toEqual(expect.arrayContaining(named.map(snake)));
	});

	it("drops the account's display name and avatar columns, keeping every account", async () => {
		db = await openDatabase(':memory:');

		const columns = async () =>
			(await sql<{ name: string }>`PRAGMA table_info(account)`.execute(db!)).rows.map(({ name }) => name);

		expect(await columns()).not.toContain('display_name');
		expect(await columns()).not.toContain('avatar_url');

		// Put the table back as 021 left it, with an account in it, and run 022 on its own.
		await sql`ALTER TABLE account ADD COLUMN display_name TEXT`.execute(db);
		await sql`ALTER TABLE account ADD COLUMN avatar_url TEXT`.execute(db);
		await sql`INSERT INTO account (did, handle, created_at, updated_at) VALUES ('did:plc:a', 'a.test', 'now', 'now')`.execute(
			db
		);
		await migrations['022_account_without_profile'].up(db);

		expect(await columns()).not.toContain('display_name');
		expect(await columns()).not.toContain('avatar_url');
		expect(await db.selectFrom('account').select(['did', 'handle']).execute()).toEqual([
			{ did: 'did:plc:a', handle: 'a.test' }
		]);
	});

	it("keeps a moderator's permissions when their column is renamed", async () => {
		db = await openDatabase(':memory:');
		// Put the column back as 012 left it, with a moderator in it, and run 031 on its own.
		await sql`ALTER TABLE staff_role RENAME COLUMN permissions TO grants`.execute(db);
		await sql`INSERT INTO staff_role (did, role, grants, created_at) VALUES ('did:plc:mod', 'moderator', '["flags"]', 'now')`.execute(
			db
		);

		await migrations['031_staff_permissions'].up(db);

		expect(await db.selectFrom('staffRole').select(['did', 'permissions']).execute()).toEqual([
			{ did: 'did:plc:mod', permissions: '["flags"]' }
		]);
	});

	it('keeps no table of events or venue approvals, which are read from their spaces', async () => {
		db = await openDatabase(':memory:');

		const kept = async () =>
			(await sql<{ name: string }>`SELECT name FROM sqlite_master WHERE type = 'table'`.execute(db!)).rows
				.map(({ name }) => name)
				.filter((name) => name === 'event' || name === 'venue_approval')
				.toSorted();

		expect(await kept()).toEqual([]);

		// Put them back as 021 made them, and run 033 on its own.
		await migrations['021_events'].up(db);
		expect(await kept()).toEqual(['event', 'venue_approval']);
		await migrations['033_no_events'].up(db);
		expect(await kept()).toEqual([]);
	});

	it("drops the performer table's slug and keeps its rows", async () => {
		db = await openDatabase(':memory:');
		// Run on their own, as the migrator can't run them again once later migrations have.
		await sql`DROP TABLE performer`.execute(db);
		await migrations['015_performers'].up(db);
		await sql`INSERT INTO performer (space_uri, skey, kind, slug, did, record, formerly, cid, updated_at)
			VALUES ('ats://root/act/a', 'a', 'act', 'crew', NULL, '{}', '[]', 'bafya', 'now')`.execute(db);

		await migrations['025_performer_without_slug'].up(db);

		expect(await db.selectFrom('performer').selectAll().execute()).toEqual([
			{
				spaceUri: 'ats://root/act/a',
				skey: 'a',
				kind: 'act',
				did: null,
				record: '{}',
				formerly: '[]',
				cid: 'bafya',
				updatedAt: 'now'
			}
		]);

		const indexes = await sql<{ name: string }>`SELECT name FROM pragma_index_list('performer') ORDER BY name`.execute(
			db
		);

		expect(indexes.rows.map((row) => row.name)).toEqual([
			'performer_did',
			'performer_skey',
			'sqlite_autoindex_performer_1'
		]);
	});

	describe('rewriting space URIs from the alpha', () => {
		const ROOT = 'did:plc:root';
		const space = `at:space/${ROOT}/computer.localnetwork.space.booking/3gig`;
		const uri = `${space}/${ROOT}/${COLLECTION.bookingStatus}/3s`;
		const alpha = (value: string) => writtenAs(value)[1];
		const at = '2026-11-01T00:00:00.000Z';

		/** Every value in the tables the alpha's rows are in, and what each should become. */
		const rows = (uriOf: (value: string) => string) => ({
			spaceWatch: {
				spaceUri: uriOf(space),
				spaceType: 'computer.localnetwork.space.booking',
				authorityDid: ROOT,
				skey: '3gig',
				spaceRev: null,
				registrationExpiresAt: null,
				notifyToken: 'token',
				lastSyncedAt: at,
				lastError: null,
				createdAt: at
			},
			bookingThread: {
				spaceUri: uriOf(space),
				skey: '3gig',
				projectUri: `at://${ROOT}/computer.localnetwork.project/3p`,
				promoterDid: 'did:plc:promoter',
				status: 'open',
				title: null,
				showDate: null,
				createdAt: at,
				updatedAt: at,
				lastActivityAt: at
			},
			bookingParticipant: { spaceUri: uriOf(space), did: 'did:plc:promoter', role: 'promoter' as const },
			bookingEvent: {
				uri: uriOf(uri),
				spaceUri: uriOf(space),
				authorDid: ROOT,
				kind: 'status' as const,
				record: JSON.stringify({ plannerShow: uriOf(uri), text: 'at the Door', list: [uriOf(space)] }),
				createdAt: at
			},
			notification: {
				id: 'n',
				recipientDid: 'did:plc:promoter',
				kind: 'booking.status',
				dedupeKey: uriOf(uri),
				subjectUri: uriOf(space),
				href: '/dashboard/bookings/3gig',
				data: JSON.stringify({ skey: '3gig' }),
				occurredAt: at,
				createdAt: at,
				readAt: null
			},
			notificationDelivery: {
				id: 'd',
				notificationId: 'n',
				did: 'did:plc:promoter',
				channel: 'email' as const,
				status: 'pending' as const,
				batchId: null,
				attempts: 0,
				nextAttemptAt: at,
				lastError: null,
				providerId: null,
				sentAt: null,
				updatedAt: at
			},
			venueBlock: {
				uri: `at://${ROOT}/${COLLECTION.venueBlock}/3b`,
				venue: uriOf(space),
				subject: `at://${ROOT}/${COLLECTION.listing}/3l`,
				createdAt: at
			}
		});

		/** A database as the migration finds it, whatever later ones change. */
		const before = async (): Promise<Db> => {
			const database = new Kysely<Database>({
				dialect: new SqliteDialect({ database: new NodeSqliteDatabase(':memory:') }),
				plugins: [new CamelCasePlugin()]
			});

			const migrator = new Migrator({ db: database, provider: { getMigrations: async () => migrations } });
			const { error } = await migrator.migrateTo('023_feature_flag_signed_out');

			if (error) throw error;

			return database;
		};

		const seed = async (database: Db, uriOf: (value: string) => string) => {
			for (const [table, row] of Object.entries(rows(uriOf)))
				// SAFETY: each key of rows() is a table, and its value one of that table's rows.
				await database
					.insertInto(table as 'kv')
					.values(row as never)
					.execute();
			await database
				.insertInto('kv')
				.values({ key: `listing_digest:${uriOf(space)}`, value: 'digest' })
				.execute();
		};

		const dump = (database: Db) =>
			Promise.all(
				[...Object.keys(rows(String)), 'kv'].map(
					async (table) => (await sql`SELECT * FROM ${sql.table(table)}`.execute(database)).rows
				)
			);

		it('rewrites them wherever they are, and the JSON that holds them, keeping the rest', async () => {
			db = await before();
			await seed(db, alpha);
			const expected = await before();
			await seed(expected, (value) => value);

			await migrations['024_space_uris'].up(db);

			expect(await dump(db)).toEqual(await dump(expected));
			expect((await sql`PRAGMA foreign_key_check`.execute(db)).rows).toEqual([]);
			await expected.destroy();
		});

		it('changes nothing when it runs again', async () => {
			db = await before();
			await seed(db, alpha);
			await migrations['024_space_uris'].up(db);
			const first = await dump(db);

			await migrations['024_space_uris'].up(db);

			expect(await dump(db)).toEqual(first);
		});

		it('rewrites every column that can hold one, but what a CID or an audit hash covers', async () => {
			db = await before();
			const URI = /^(uri|.*_uri|venue|venue_space|source|dedupe_key)$/;
			const JSON_COLUMN = /^(record|data)$/;
			const PUBLIC = /project_uri$|epk_uri$|^venue_block\.uri$/;

			const { rows: columns } = await sql<{ table: string; name: string; type: string }>`
				SELECT m.name AS "table", c.name, c.type FROM sqlite_master m, pragma_table_info(m.name) c
				WHERE m.type = 'table' AND m.name NOT GLOB 'sqlite_*' AND m.name NOT GLOB 'kysely_*' AND m.name <> 'kv'
			`.execute(db);

			const value = ({ name, type }: { name: string; type: string }) => {
				if (type !== 'TEXT') return type === 'BLOB' ? new Uint8Array([1]) : 1;

				return JSON_COLUMN.test(name) ? JSON.stringify({ at: alpha(uri) }) : alpha(uri);
			};

			await sql`PRAGMA foreign_keys = OFF`.execute(db);

			for (const [table, cells] of Map.groupBy(columns, (column) => column.table))
				await sql`
					INSERT INTO ${sql.table(table)} (${sql.join(cells.map(({ name }) => sql.ref(name)))})
					VALUES (${sql.join(cells.map(value))})
				`.execute(db);

			await migrations['024_space_uris'].up(db);
			const left: string[] = [];

			for (const { table, name } of columns.filter(
				(column) => URI.test(column.name) || JSON_COLUMN.test(column.name)
			)) {
				const { rows: found } = await sql<{ text: string }>`
					SELECT ${sql.ref(name)} AS text FROM ${sql.table(table)}
				`.execute(db);

				if (found.some(({ text }) => text.includes('/space/'))) left.push(`${table}.${name}`);
			}

			expect(left.filter((column) => !PUBLIC.test(column))).toEqual(['audit_copy.record']);
		});
	});

	it('sends again the audit copies refused for naming the space as the alpha did, and no other failed ones', async () => {
		db = await openDatabase(':memory:');

		const alphaRef =
			'Invalid space-ref (got "at://did:plc:root/space/computer.localnetwork.space.audit/main") at $.space';

		const later = '2999-01-01T00:00:00.000Z';

		const entry = (seq: number, copies: Partial<Database['auditEntry']>): Insertable<Database['auditEntry']> => ({
			id: `e${seq}`,
			seq,
			actorDid: 'did:plc:alice',
			action: 'profile.save',
			summary: 'Updated their profile',
			outcome: 'success',
			via: 'web',
			createdAt: '2026-11-25T00:00:00.000Z',
			prevHash: '',
			hash: `h${seq}`,
			rootStatus: 'written',
			rootAttempts: 0,
			rootError: null,
			actorStatus: 'written',
			actorAttempts: 0,
			actorError: null,
			nextAttemptAt: null,
			...copies
		});

		await db
			.insertInto('auditEntry')
			.values([
				entry(1, { rootStatus: 'failed', rootAttempts: 12, rootError: alphaRef }),
				entry(2, { actorStatus: 'failed', actorAttempts: 12, actorError: alphaRef }),
				// Its root copy still waits for a later try, which this one's moves up.
				entry(3, {
					rootStatus: 'pending',
					rootAttempts: 4,
					actorStatus: 'failed',
					actorError: alphaRef,
					nextAttemptAt: later
				}),
				entry(4, { rootStatus: 'failed', rootAttempts: 12, rootError: 'getBlob: HTTP 502' }),
				entry(5, { rootStatus: 'failed', rootError: 'Root copy in the repo does not match this entry' })
			])
			.execute();

		const before = Date.now();
		await migrations['036_audit_space_ref_retry'].up(db);
		const rows = await db.selectFrom('auditEntry').selectAll().orderBy('seq').execute();

		/** Each copy's status, tries and error, root then actor. */
		const copies = rows.map((row) => [
			[row.rootStatus, row.rootAttempts, row.rootError],
			[row.actorStatus, row.actorAttempts, row.actorError]
		]);

		expect(copies).toEqual([
			[
				['pending', 0, null],
				['written', 0, null]
			],
			[
				['written', 0, null],
				['pending', 0, null]
			],
			[
				['pending', 4, null],
				['pending', 0, null]
			],
			[
				['failed', 12, 'getBlob: HTTP 502'],
				['written', 0, null]
			],
			[
				['failed', 0, 'Root copy in the repo does not match this entry'],
				['written', 0, null]
			]
		]);

		const due = rows.slice(0, 3).map(({ nextAttemptAt }) => Date.parse(nextAttemptAt ?? ''));

		expect(due.every((at) => at >= before && at <= Date.now())).toBe(true);
		expect(rows.slice(3).map(({ nextAttemptAt }) => nextAttemptAt)).toEqual([null, null]);
	});

	it('maps camelCase columns, binary values, and booleans', async () => {
		db = await openDatabase(':memory:');
		const lt = new Uint8Array([1, 2, 3]);
		await db
			.insertInto('syncedRepo')
			.values({
				spaceUri: 's',
				repoDid: 'did:plc:a',
				pdsUrl: 'http://x',
				rev: '1',
				ltHash: lt,
				commitHash: null,
				lastSyncedAt: 'now',
				lastError: null
			})
			.execute();
		const row = await db.selectFrom('syncedRepo').selectAll().executeTakeFirstOrThrow();
		expect(Buffer.from(row.ltHash)).toEqual(Buffer.from(lt));
		await db
			.insertInto('account')
			.values({
				did: 'did:plc:a',
				handle: null,
				pdsUrl: null,
				// A boolean bound through the adapter is stored as 1.
				spacesCapable: sql<number>`${true}`,
				grantedScope: null,
				createdAt: 'now',
				updatedAt: 'now',
				lastLoginAt: null
			})
			.execute();
		const account = await db.selectFrom('account').select('spacesCapable').executeTakeFirstOrThrow();
		expect(account.spacesCapable).toBe(1);
	});

	it('names performers on threads, and keeps no per-project tables or columns and no press kit view receipts', async () => {
		db = await openDatabase(':memory:');

		const columns = async (table: string) =>
			(await sql<{ name: string }>`SELECT name FROM pragma_table_info(${table})`.execute(db!)).rows.map(
				(row) => row.name
			);

		expect(await columns('booking_thread')).toContain('performer_uri');
		expect((await columns('request')).filter((name) => name.includes('project'))).toEqual([]);
		expect(await columns('project_details')).toEqual([]);
		expect(await columns('epk_view')).toEqual([]);
	});

	it('parses JSON defensively', () => {
		expect(parseJson('[1]', [])).toEqual([1]);
		expect(parseJson('nope', 'fallback')).toBe('fallback');
		expect(parseJson(null, 0)).toBe(0);
	});
});
