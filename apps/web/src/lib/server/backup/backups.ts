import { createReadStream, createWriteStream, existsSync, mkdirSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import { pipeline } from 'node:stream/promises';
import { createGunzip, createGzip } from 'node:zlib';
import type { Logger } from '../logger.ts';
import type { BackupSettings } from './config.ts';
import { decrypt, encrypt } from './encryption.ts';
import { expiredBackups, isBackupDue, type RetentionPolicy, type StoredBackup } from './retention.ts';
import { type BackupStore, createStore } from './store.ts';

const PREFIX = 'localnetwork-db/';

// The time it was taken, as an ISO timestamp without its separators: localnetwork-db/20261030T001500123Z.sqlite.gz.enc.
const KEY = /^localnetwork-db\/(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(\d{3})Z\.sqlite\.gz\.enc$/;

// Backups from before they were encrypted. The next backup deletes them, so the bucket keeps no plaintext.
const UNENCRYPTED = /^localnetwork-db\/\d{8}T\d{9}Z\.sqlite\.gz$/;

export const backupKey = (takenAt: Date) => `${PREFIX}${takenAt.toISOString().replace(/[-:.]/g, '')}.sqlite.gz.enc`;

function requireKey(encryptionKey: Buffer | undefined): Buffer {
	if (!encryptionKey) throw new Error("BACKUP_ENCRYPTION_KEY isn't set, and backups are only stored encrypted with it");

	return encryptionKey;
}

function parseKey(key: string): StoredBackup | undefined {
	const parts = KEY.exec(key);

	if (!parts) return undefined;
	const [, year, month, day, hour, minute, second, ms] = parts;

	return { key, takenAt: new Date(`${year}-${month}-${day}T${hour}:${minute}:${second}.${ms}Z`) };
}

/** The bucket's backups, newest first. Anything else in the bucket is left out, so it's never deleted. */
export async function listBackups(store: BackupStore): Promise<StoredBackup[]> {
	const backups = (await store.list(PREFIX)).map(parseKey).filter((parsed) => parsed !== undefined);

	return backups.sort((a, b) => b.takenAt.getTime() - a.takenAt.getTime());
}

function openDatabase(path: string): DatabaseSync {
	const db = new DatabaseSync(path);
	db.exec('PRAGMA busy_timeout = 5000');

	return db;
}

/** Throws unless the file is a whole, uncorrupted SQLite database. */
function checkIntegrity(path: string) {
	const db = new DatabaseSync(path);

	try {
		const rows = db.prepare('PRAGMA integrity_check').all();
		const problems = rows.map((row) => String(row.integrity_check)).filter((result) => result !== 'ok');

		if (problems.length > 0) throw new Error(`${path} is damaged: ${problems.slice(0, 5).join('; ')}`);
	} finally {
		db.close();
	}
}

// Pages per backup step: all of them (Node takes no -1, SQLite's "all"), since a write from the app
// between steps would start the copy over. In WAL mode one step holds a read lock, which doesn't
// stop the app writing, and Node runs it off the main thread.
const ALL_PAGES = 2 ** 31 - 1;

/**
 * Copies one database into another with SQLite's online backup, which gives a consistent copy while
 * the app keeps reading and writing (unlike copying the file and its WAL).
 */
async function copyDatabase(from: string, to: string) {
	const source = openDatabase(from);

	try {
		await backup(source, to, { rate: ALL_PAGES });
	} finally {
		source.close();
	}
}

async function withScratch<T>(task: (dir: string) => Promise<T>): Promise<T> {
	const dir = await mkdtemp(join(tmpdir(), 'localnetwork-backup-'));

	try {
		return await task(dir);
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}

type BackupOptions = {
	databasePath: string;
	store: BackupStore;
	keep: RetentionPolicy;
	encryptionKey: Buffer | undefined;
	logger: Logger;
	now?: Date;
};

/**
 * Snapshots the database, uploads it gzipped and encrypted, then deletes the backups the retention
 * policy no longer keeps and any left from before backups were encrypted.
 */
export async function takeBackup({
	databasePath,
	store,
	keep,
	encryptionKey,
	logger,
	now = new Date()
}: BackupOptions) {
	const cipherKey = requireKey(encryptionKey);

	if (!existsSync(databasePath)) throw new Error(`${databasePath} doesn't exist, so there's nothing to back up`);
	const started = performance.now();
	const key = backupKey(now);

	const bytes = await withScratch(async (dir) => {
		const snapshot = join(dir, 'snapshot.sqlite');
		await copyDatabase(databasePath, snapshot);
		checkIntegrity(snapshot);
		const encrypted = `${snapshot}.gz.enc`;
		await pipeline(createReadStream(snapshot), createGzip(), encrypt(cipherKey), createWriteStream(encrypted));

		return store.upload(key, encrypted);
	});

	const unencrypted = (await store.list(PREFIX)).filter((stored) => UNENCRYPTED.test(stored));
	const deleted = [...expiredBackups(await listBackups(store), keep).map((old) => old.key), ...unencrypted];

	for (const old of deleted) await store.delete(old);
	logger.info('backed up the database', { key, bytes, ms: Math.round(performance.now() - started), deleted });

	return { key, bytes, deleted };
}

type RestoreOptions = {
	key: string;
	targetPath: string;
	store: BackupStore;
	encryptionKey: Buffer | undefined;
	logger: Logger;
};

/**
 * Writes a backup over the database at `targetPath`, with the same online backup, so it's safe while
 * the app has the database open. The app keeps some state in memory, so restart it afterwards. The
 * database it replaces is kept beside it as `<name>.before-restore`.
 */
export async function restoreBackup({ key, targetPath, store, encryptionKey, logger }: RestoreOptions) {
	if (!parseKey(key)) throw new Error(`${key} isn't a backup's key (\`list\` shows them)`);
	const cipherKey = requireKey(encryptionKey);

	await withScratch(async (dir) => {
		const encrypted = join(dir, 'snapshot.sqlite.gz.enc');
		const gzipped = join(dir, 'snapshot.sqlite.gz');
		const snapshot = join(dir, 'snapshot.sqlite');
		await store.download(key, encrypted);
		// Decrypted whole before gunzip reads it, so a wrong key fails as one, not as a damaged gzip.
		await pipeline(createReadStream(encrypted), decrypt(cipherKey), createWriteStream(gzipped));
		await pipeline(createReadStream(gzipped), createGunzip(), createWriteStream(snapshot));
		checkIntegrity(snapshot);

		const previous = existsSync(targetPath) ? `${targetPath}.before-restore` : null;

		if (previous) await copyDatabase(targetPath, previous);
		else mkdirSync(dirname(targetPath), { recursive: true });
		await copyDatabase(snapshot, targetPath);
		logger.info('restored the database', { key, targetPath, previous });
	});
}

type ScheduleOptions = { databasePath: string; settings: BackupSettings; logger: Logger; startedAt?: Date };

/** How the app's backups are going, for the System page and /healthz. */
export type BackupStatus = {
	/** When the newest backup was taken, as far as this process knows (the bucket's listing, then its own). */
	latestAt: string | null;
	/** The last backup this process tried, and why it failed. Null until it has tried one. */
	lastAttempt: { at: string; error: string | null } | null;
	/** No backup in the last two days (counted from when the app started, while it knows of none). */
	stale: boolean;
};

const STALE_AFTER_MS = 2 * 86_400_000;

/**
 * The app's daily backup: `runIfDue` backs up once per UTC day, on its first run that day. It lists
 * the bucket once, then remembers when it last backed up. A failure is logged and kept for
 * `status()` rather than thrown, and the next run tries again.
 */
export function dailyBackups({ databasePath, settings, logger, startedAt = new Date() }: ScheduleOptions) {
	const store = createStore(settings);
	let latest: Date | undefined;
	let listed = false;
	let lastAttempt: BackupStatus['lastAttempt'] = null;

	return {
		async runIfDue(now = new Date()) {
			try {
				if (!listed) {
					latest = (await listBackups(store))[0]?.takenAt;
					listed = true;
				}

				if (!isBackupDue(latest, now)) return undefined;

				const result = await takeBackup({
					databasePath,
					store,
					keep: settings.keep,
					encryptionKey: settings.encryptionKey,
					logger,
					now
				});

				latest = now;
				lastAttempt = { at: now.toISOString(), error: null };

				return result;
			} catch (error) {
				logger.error('could not back up the database', { err: error });
				const message = error instanceof Error ? error.message : String(error);
				lastAttempt = { at: now.toISOString(), error: message.slice(0, 200) };

				return undefined;
			}
		},

		status(now = new Date()): BackupStatus {
			const since = latest ?? startedAt;

			return {
				latestAt: latest?.toISOString() ?? null,
				lastAttempt,
				stale: now.getTime() - since.getTime() > STALE_AFTER_MS
			};
		},

		close: () => store.close()
	};
}
