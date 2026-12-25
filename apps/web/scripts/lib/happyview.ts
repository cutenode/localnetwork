import { execFile } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { isCidForBytes, parseCid } from '@atproto/lex-data';
import type { LexiconDoc } from '@atproto/lexicon';
import { parse } from 'smol-toml';
import { GenericContainer, type StartedTestContainer, Wait } from 'testcontainers';
import { getReaperImage } from 'testcontainers/build/reaper/reaper.js';
import { z } from 'zod';
import { HAPPYVIEW_PERMISSIONS, HappyViewClient } from '../../src/lib/server/happyview/client.ts';
import type { SeededRecord } from '../../src/lib/server/testing/happyview.ts';
import { dashboardScripts } from './happyview-dashboard-scripts.ts';
import { uploadDashboardScripts } from './happyview-deploy.ts';
import { pullMissingImages } from '../../../../tools/docker/pull.ts';
import { offlineProject } from './happyview-network-lexicons.ts';
import { PROJECT } from './happyview-project.ts';
import { startJetstream } from './jetstream.ts';

/** The HappyView production runs, as happyview/happyview.toml pins it. */
const IMAGE = 'ghcr.io/gamesgamesgamesgamesgames/happyview:3.0.0-beta.42';

/**
 * HappyView's database, as in production, whose dialect the scripts' SQL is written in. v3 needs Postgres 17 or later.
 */
const POSTGRES_IMAGE = 'postgres:17.11-alpine';

/**
 * The plugins the project's scripts need, as happyview.lock pins them for the deploy: each one's id, and the CIDs of its
 * manifest and module in HappyView's plugin registry. Production runs these too.
 */
const lockedPlugins = z
	.object({
		plugin: z.array(z.object({ id: z.string(), manifest_blob_cid: z.string(), package_cid: z.string() }))
	})
	.transform(({ plugin }) =>
		plugin.map(({ id, manifest_blob_cid, package_cid }) => ({ id, manifest: manifest_blob_cid, module: package_cid }))
	);

const REGISTRY_ARTIFACT = 'https://api.happyproto.at/xrpc/at.happyproto.registry.getArtifact';

/** Kept between runs, so only the first one downloads the plugins. */
const PLUGIN_CACHE = fileURLToPath(new URL('../../node_modules/.cache/happyview-plugins', import.meta.url));

const pluginManifest = z.object({ wasm_file: z.string() });

const apiKeyOutput = z.object({ key: z.string() });

const ADMIN_DID = 'did:web:localhost';

/**
 * Production's script limits, which System > General sets: instructions and seconds a run. web-ci.yml's happyview job
 * runs the project's own tests at the same.
 */
const PRODUCTION_LIMITS = { script_instruction_limit: 1_000_000, script_wall_clock_seconds: 10 };

/** Where the container sees the project, which it builds and serves at boot (HAPPYVIEW_PROJECT). */
const PROJECT_MOUNT = '/project';

/**
 * Where Postgres puts the socket HappyView reaches it by, at the same path in both containers. Not the image's own
 * /var/run/postgresql: its entrypoint hands that to the postgres user with the sticky bit set, so on Linux the files
 * Postgres leaves in it are ones this process can't remove.
 */
const SOCKET_MOUNT = '/sockets';

/** What HappyView logs (at info) once its port is bound. */
const LISTENING = 'HappyView is listening';

const execFileAsync = promisify(execFile);

export type HappyView = {
	url: string;
	apiKey: string;
	/** Lets a script run take `limit` instructions, rather than production's 1,000,000. */
	limitInstructions(limit: number): Promise<void>;
	/** Replaces every record it holds with `records`, stored as they are, without running their record scripts. */
	seed(records: SeededRecord[]): Promise<void>;
	stop(): Promise<void>;
};

/**
 * Runs a real HappyView in Docker for development and tests: host networking so it reaches the local PLC and PDS,
 * Postgres in a container of its own, reached over its socket, a Jetstream stand-in fed by the PDS firehose, and the
 * plugins happyview.lock pins. It serves the HappyView project (happyview/, as `pnpm happyview:project` last wrote it)
 * and the dashboard's record scripts, uploaded the way the deploy uploads them, with the script variables production
 * sets by hand (ROOT_DID, and USERINPUT_SPACE when there's one) and production's script limits. The other authorities'
 * lexicons the project tracks from the network are uploaded from lexicons/network/ instead (`offlineProject`), so
 * starting it needs no internet. Resolves once it answers, with an API key holding the app's permissions. `stop()`
 * removes both containers and their data, and testcontainers' Ryuk removes them once this process is gone when it never
 * called `stop()` (a killed test run). Set DEBUG=testcontainers:containers to see their output.
 */
export async function startHappyView(options: {
	plcUrl: string;
	pdsUrl: string;
	rootDid: string;
	userinputSpace?: string;
}): Promise<HappyView> {
	await pullImages();
	await cachePlugins();

	const project = offlineProject(await readFile(join(PROJECT, 'happyview.toml'), 'utf8'));

	const jetstream = await startJetstream(options);
	const sockets = await mkdtemp(join(tmpdir(), 'happyview-postgres-'));
	// Holds the project's happyview.toml as `offlineProject` leaves it, mounted over the project's own. Each HappyView
	// has its own, written whole before it's mounted and never replaced: with one shared file renamed over for each
	// start, Docker once failed to mount it ("error while creating mount source path ... file exists").
	const config = await mkdtemp(join(tmpdir(), 'happyview-config-'));
	const sessionSecret = randomBytes(32).toString('hex');
	const databasePassword = randomBytes(16).toString('hex');
	const containers: StartedTestContainer[] = [];

	// The containers go first: a caller that exits before the rest closes (dev-network gives it 5s) leaves none behind.
	const stop = async () => {
		await Promise.all(containers.map((container) => container.stop()));
		await jetstream.close();
		await rm(sockets, { recursive: true, force: true });
		await rm(config, { recursive: true, force: true });
	};

	const env = {
		DATABASE_URL: `postgres://happyview:${databasePassword}@localhost/happyview?host=${SOCKET_MOUNT}`,
		// No port: it isn't known until HappyView binds one. HappyView matches requests to its domain by host alone, and
		// only parts nothing here sets up read the port: dashboard OAuth sign-in, a did:web service identity, tickets.
		PUBLIC_URL: 'http://127.0.0.1',
		HOST: '127.0.0.1',
		// The kernel picks a free port and binds it in one step, so no other process can take it first (`listeningPort`).
		PORT: '0',
		PLC_URL: options.plcUrl,
		// Only network-wide backfills ask the relay; targeted ones (with a DID) read the PDS.
		RELAY_URL: options.pdsUrl,
		JETSTREAM_URL: jetstream.url,
		// The stand-in serves only v1's /subscribe, and answers v2's path with a 400, which `auto` doesn't fall back on.
		JETSTREAM_PROTOCOL: 'v1',
		// Loaded before HappyView listens, so listening also means scripts can run.
		PLUGIN_DIR: '/plugins',
		HAPPYVIEW_PROJECT: PROJECT_MOUNT,
		// Nothing installs from the registry here, so HappyView never needs to read it.
		PLUGIN_REGISTRY_URL: 'off',
		SESSION_SECRET: sessionSecret,
		TOKEN_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
		// run.rs's info line saying it's listening is what `listening` waits for.
		RUST_LOG: 'warn,happyview::run=info'
	};

	try {
		// Postgres's own user writes the socket here, and nothing else needs to list it.
		await chmod(sockets, 0o733);

		const postgres = new GenericContainer(POSTGRES_IMAGE)
			// The data lives in memory and goes with the container.
			.withTmpFs({ '/var/lib/postgresql/data': 'rw' })
			.withBindMounts([{ source: sockets, target: SOCKET_MOUNT }])
			.withEnvironment({ POSTGRES_USER: 'happyview', POSTGRES_PASSWORD: databasePassword })
			// Only a socket, so no port to pick and lose to another process. It goes in the image's own directory too, where
			// the entrypoint's setup looks for it. The directory queries' jsonb_array_elements chains plan far above
			// jit_above_cost, so this image's JIT spent seconds compiling getCharts on every call for a few milliseconds of
			// work. Production answers it without that wait.
			.withCommand([
				'-c',
				'listen_addresses=',
				'-c',
				`unix_socket_directories=/var/run/postgresql,${SOCKET_MOUNT}`,
				'-c',
				'jit=off'
			])
			// The image's first start runs its setup on a server of its own, then restarts it, so the second server to say
			// so is the one HappyView gets.
			.withWaitStrategy(Wait.forLogMessage('database system is ready to accept connections', 2))
			.withStartupTimeout(30_000);

		const database = await postgres.start();

		containers.push(database);

		const configFile = join(config, 'happyview.toml');
		await writeFile(configFile, project.config);

		const happyView = await new GenericContainer(IMAGE)
			.withNetworkMode('host')
			.withBindMounts([
				{ source: PLUGIN_CACHE, target: '/plugins', mode: 'ro' },
				{ source: PROJECT, target: PROJECT_MOUNT, mode: 'ro' },
				{ source: configFile, target: `${PROJECT_MOUNT}/happyview.toml`, mode: 'ro' },
				{ source: sockets, target: SOCKET_MOUNT }
			])
			.withEnvironment(env)
			.start();

		containers.push(happyView);

		await listening(happyView);

		const url = `http://127.0.0.1:${await listeningPort(happyView)}`;
		// Docker on a Mac (OrbStack) forwards the port to this side a moment after HappyView binds it.
		await waitForHealth(`${url}/health`, happyView.getId());

		const admin = await adminSession(url, sessionSecret);

		// Before the scripts, so the dashboard's record scripts find their collections' lexicons, as in production.
		for (const lexicon of project.lexicons) await admin.putLexicon(lexicon);

		const variables = { ROOT_DID: options.rootDid, USERINPUT_SPACE: options.userinputSpace };

		for (const [key, value] of Object.entries(variables)) if (value) await admin.setVariable(key, value);

		for (const [key, value] of Object.entries(PRODUCTION_LIMITS)) await admin.setSetting(key, value);

		const deploy = new HappyViewClient({
			url,
			apiKey: await admin.createKey('deploy', ['scripts:read', 'scripts:manage'])
		});

		await uploadDashboardScripts(deploy, await dashboardScripts());

		return {
			url,
			apiKey: await admin.createKey('localnetwork', [...HAPPYVIEW_PERMISSIONS]),
			limitInstructions: (limit) => admin.setSetting('script_instruction_limit', limit),
			seed: (records) => seed(database, records),
			stop
		};
	} catch (error) {
		await stop().catch(() => undefined);
		throw error;
	}
}

/**
 * Fills the plugin cache, mounted as HappyView's PLUGIN_DIR: each plugin's manifest and the module it names, in a
 * directory of its own. A plugin loaded from there gets the capabilities its manifest declares.
 */
async function cachePlugins(): Promise<void> {
	const plugins = lockedPlugins.parse(parse(await readFile(join(PROJECT, 'happyview.lock'), 'utf8')));

	for (const { id, ...cids } of plugins) {
		const dir = join(PLUGIN_CACHE, id);
		await mkdir(dir, { recursive: true });

		const manifest = pluginManifest.parse(
			JSON.parse((await cached(join(dir, 'manifest.json'), cids.manifest)).toString())
		);

		await cached(join(dir, manifest.wasm_file), cids.module);
	}
}

/** The file at `path`, first downloaded from the registry unless it's there already and matches `cid`. */
async function cached(path: string, cid: string): Promise<Buffer> {
	const expected = parseCid(cid);
	const existing = await readFile(path).catch(() => null);

	if (existing && (await isCidForBytes(expected, existing))) return existing;

	console.log(`Downloading ${cid} from HappyView's plugin registry (first run only)`);

	const response = await fetch(`${REGISTRY_ARTIFACT}?cid=${cid}`);

	if (!response.ok) throw new Error(`HappyView's plugin registry answered ${response.status} for ${cid}`);

	const bytes = Buffer.from(await response.arrayBuffer());

	if (!(await isCidForBytes(expected, bytes)))
		throw new Error(`HappyView's plugin registry sent other bytes for ${cid}`);

	// Renamed into place, so a HappyView starting beside this one never loads a half-written file.
	const staged = `${path}.${randomBytes(4).toString('hex')}`;
	await writeFile(staged, bytes);
	await rename(staged, path);

	return bytes;
}

/**
 * With no SUPERADMIN_DID, whoever first uses HappyView's admin API with a session becomes its super user. So this signs
 * a session cookie the way its cookie library does, which runs that bootstrap, and does with it what production's
 * operators do by hand in the dashboard: set script variables and create API keys. The app gets a key with only the
 * permissions it documents, so dev and tests catch it needing more.
 */
async function adminSession(url: string, sessionSecret: string) {
	// The cookie crate's `Key::derive_from`: HKDF-Expand with the secret as the PRK, signing key first.
	const signingKey = createHmac('sha256', sessionSecret)
		.update('COOKIE;SIGNED:HMAC-SHA256;PRIVATE:AEAD-AES-256-GCM\x01')
		.digest();

	// A signed cookie's value is the base64 HMAC-SHA256 of the value, then the value.
	const signature = createHmac('sha256', signingKey).update(ADMIN_DID).digest('base64');
	const headers = { cookie: `happyview_session=${signature}${ADMIN_DID}`, 'content-type': 'application/json' };

	const send = async (path: string, body?: AdminBody, method: 'POST' | 'PUT' = 'POST') => {
		const response = await fetch(`${url}${path}`, {
			method: body ? method : 'GET',
			headers,
			body: body && JSON.stringify(body)
		});

		if (!response.ok) throw new Error(`HappyView ${path} answered ${response.status}: ${await response.text()}`);

		return response;
	};

	// Any authenticated admin request makes the first caller the super user.
	await send('/admin/permissions');

	return {
		/** Saves `lexicon` as a dashboard lexicon, with no backfill, as HappyView tracks a network lexicon at boot. */
		async putLexicon(lexicon: LexiconDoc): Promise<void> {
			await send('/admin/lexicons', { lexicon_json: lexicon, backfill: false });
		},

		async setVariable(key: string, value: string): Promise<void> {
			await send('/admin/script-variables', { key, value });
		},

		/** Sets an instance setting, as System > General does. */
		async setSetting(key: string, value: number): Promise<void> {
			await send(`/admin/settings/${key}`, { value: String(value) }, 'PUT');
		},

		/** A new API key with `permissions`. */
		async createKey(name: string, permissions: string[]): Promise<string> {
			const response = await send('/admin/api-keys', { name, permissions });

			return apiKeyOutput.parse(await response.json()).key;
		}
	};
}

/** What the setup sends: a lexicon, a script variable, a setting's value, or an API key to create. */
type AdminBody =
	| { lexicon_json: LexiconDoc; backfill: boolean }
	| { key: string; value: string }
	| { value: string }
	| { name: string; permissions: string[] };

/** Where seed() puts the records, in Postgres's container, for Postgres to read. */
const SEED_FILE = '/tmp/seed.json';

/**
 * Replaces every record HappyView holds with `records`, stored as they are without running their record scripts:
 * copied into Postgres's container as JSON, then read by Postgres into the record store's happyview_records view, which
 * files each one under its account and collection as HappyView's own writes are. Copied, not written to the socket
 * directory both containers mount: on a Mac, Postgres read a large file there before all of it had arrived.
 */
async function seed(postgres: StartedTestContainer, records: SeededRecord[]): Promise<void> {
	await postgres.copyContentToContainer([{ content: JSON.stringify(records), target: SEED_FILE, mode: 0o644 }]);

	// One statement, so one transaction: a failed insert leaves the records as they were.
	const { output, exitCode } = await postgres.exec([
		'psql',
		'--username=happyview',
		'--set=ON_ERROR_STOP=1',
		'--command',
		`DELETE FROM happyview_records; INSERT INTO happyview_records (did, collection, rkey, cid, record)
		SELECT did, collection, rkey, cid, record::text FROM json_to_recordset(pg_read_file('${SEED_FILE}')::json)
			AS seeded(did text, collection text, rkey text, cid text, record json)`
	]);

	// psql prints the last statement's status: the insert's, with how many records it stored.
	if (exitCode !== 0 || !output.includes(`INSERT 0 ${records.length}\n`))
		throw new Error(`Seeding HappyView's records failed:\n${output}`);
}

/**
 * Waits for the container `id` to answer `url`, with its last lines of output if it doesn't within 30s. Host networking
 * keeps testcontainers' HTTP wait from reaching it.
 */
export async function waitForHealth(url: string, id: string): Promise<void> {
	const deadline = Date.now() + 30_000;

	while (Date.now() < deadline) {
		const healthy = await fetch(url).then(
			(response) => response.ok,
			() => false
		);

		if (healthy) return;
		await sleep(100);
	}

	throw new Error(`Container ${id} did not answer ${url} within 30s:\n${await docker('logs', '--tail', '20', id)}`);
}

/**
 * Reads the container's output until HappyView says it's listening. Throws with the last lines of output when HappyView
 * exits or takes over 30s first.
 */
async function listening(container: StartedTestContainer): Promise<void> {
	const output = await container.logs();
	const lines = createInterface({ input: output });
	const timeout = setTimeout(() => lines.close(), 30_000);

	try {
		for await (const line of lines) if (line.includes(LISTENING)) return;
	} finally {
		clearTimeout(timeout);
		output.destroy();
	}

	throw new Error(`HappyView did not listen within 30s:\n${await docker('logs', '--tail', '20', container.getId())}`);
}

/**
 * The port HappyView listens on. It binds port 0 and logs only the address it was given (run.rs), so this reads its
 * listening socket from /proc: the one TCP socket in LISTEN state whose inode is among HappyView's (pid 1's) open files.
 */
async function listeningPort(container: StartedTestContainer): Promise<number> {
	const { output, exitCode } = await container.exec(['sh', '-c', 'readlink /proc/1/fd/*; cat /proc/net/tcp']);

	if (exitCode !== 0) throw new Error(`Reading HappyView's sockets failed:\n${output}`);

	const inodes = new Set([...output.matchAll(/^socket:\[(\d+)\]$/gm)].map(([, inode]) => inode));

	// /proc/net/tcp's columns: slot, local address (hex IP:port), remote address, state (0A is LISTEN), ..., inode.
	const ports = output
		.split('\n')
		.map((line) => line.trim().split(/\s+/))
		.filter((columns) => columns[3] === '0A' && inodes.has(columns[9]))
		.map((columns) => Number.parseInt(columns[1].split(':')[1], 16));

	if (ports.length !== 1) throw new Error(`HappyView listens on ${ports.length} ports, not 1:\n${output}`);

	return ports[0];
}

/**
 * Pulls the images HappyView and testcontainers' Ryuk run that Docker doesn't have yet, a Docker Hub one from a mirror
 * first (tools/docker/pull.ts). The jobs that start HappyView in CI run it first (`pnpm happyview:pull`).
 */
export async function pullImages(): Promise<void> {
	await checkDocker();
	await pullMissingImages([IMAGE, POSTGRES_IMAGE, getReaperImage()]);
}

/**
 * Says what to do when Docker is missing or its daemon isn't running. `docker info` fails in both
 * cases, while other commands' errors for a stopped daemon vary between Docker versions.
 */
export async function checkDocker(): Promise<void> {
	await execFileAsync('docker', ['info']).catch((error) => {
		// SAFETY: execFile rejects with the spawn error code or the command's output.
		const isMissing = (error as NodeJS.ErrnoException).code === 'ENOENT';

		throw new Error(`HappyView runs in Docker: ${isMissing ? 'install' : 'start'} Docker (or OrbStack) first.`, {
			cause: error
		});
	});
}

/** Runs the docker CLI and returns everything it printed. */
export async function docker(...args: string[]): Promise<string> {
	try {
		const { stdout, stderr } = await execFileAsync('docker', args);

		return stdout + stderr;
	} catch (error) {
		// SAFETY: execFile rejects with the command's output.
		const { stderr } = error as { stderr?: string };

		throw new Error(`docker ${args[0]} failed: ${stderr?.trim()}`, { cause: error });
	}
}
