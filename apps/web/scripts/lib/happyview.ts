import { execFile, execFileSync } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { type AddressInfo, createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { isCidForBytes, parseCid } from '@atproto/lex-data';
import type { LexiconDoc } from '@atproto/lexicon';
import { parse } from 'smol-toml';
import { z } from 'zod';
import { HAPPYVIEW_PERMISSIONS, HappyViewClient } from '../../src/lib/server/happyview/client.ts';
import { dashboardScripts } from './happyview-dashboard-scripts.ts';
import { uploadDashboardScripts } from './happyview-deploy.ts';
import { offlineProject } from './happyview-network-lexicons.ts';
import { PROJECT } from './happyview-project.ts';
import { startJetstream } from './jetstream.ts';

/** The HappyView production runs, as happyview/happyview.toml pins it. */
const IMAGE = 'ghcr.io/gamesgamesgamesgamesgames/happyview:3.0.0-beta.25';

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

/** Where the container sees the project, which it builds and serves at boot (HAPPYVIEW_PROJECT). */
const PROJECT_MOUNT = '/project';

/** The project's happyview.toml as `offlineProject` leaves it, mounted over the project's own. */
const PROJECT_CONFIG = fileURLToPath(
	new URL('../../node_modules/.cache/happyview-project/happyview.toml', import.meta.url)
);

const execFileAsync = promisify(execFile);

export type HappyView = { url: string; apiKey: string; stop(): Promise<void> };

/**
 * Runs a real HappyView in Docker for development and tests: host networking so it reaches the local PLC and PDS,
 * Postgres in a container of its own, a Jetstream stand-in fed by the PDS firehose, and the plugins happyview.lock pins.
 * It serves the HappyView project (happyview/, as `pnpm happyview:project` last wrote it) and the dashboard's record
 * scripts, uploaded the way the deploy uploads them, with the script variables production sets by hand: ROOT_DID, and
 * USERINPUT_SPACE when there's one. The other authorities' lexicons the project tracks from the network are uploaded
 * from lexicons/network/ instead (`offlineProject`), so starting it needs no internet. Resolves once it answers, with an
 * API key holding the app's permissions. `stop()` removes both containers and their data.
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

	const name = `localnetwork-happyview-${randomBytes(4).toString('hex')}`;
	const database = `${name}-postgres`;
	const jetstream = await startJetstream(options);
	const port = await freePort();
	const databasePort = await freePort();
	const url = `http://127.0.0.1:${port}`;
	const sessionSecret = randomBytes(32).toString('hex');
	const databasePassword = randomBytes(16).toString('hex');
	const remove = () => execFileSync('docker', ['rm', '--force', name, database], { stdio: 'ignore' });
	// The containers outlive this process, so an exit that skips stop() (a failed test setup) removes them too.
	process.once('exit', remove);

	// The containers go first: a caller that exits before the rest closes (dev-network gives it 5s) leaves none behind.
	const stop = async () => {
		remove();
		process.off('exit', remove);
		await jetstream.close();
	};

	const env = {
		DATABASE_URL: `postgres://happyview:${databasePassword}@127.0.0.1:${databasePort}/happyview`,
		PUBLIC_URL: url,
		HOST: '127.0.0.1',
		PORT: String(port),
		PLC_URL: options.plcUrl,
		// Only network-wide backfills ask the relay; targeted ones (with a DID) read the PDS.
		RELAY_URL: options.pdsUrl,
		JETSTREAM_URL: jetstream.url,
		// The stand-in serves only v1's /subscribe, and answers v2's path with a 400, which `auto` doesn't fall back on.
		JETSTREAM_PROTOCOL: 'v1',
		// Loaded before HappyView answers, so /health also means scripts can run.
		PLUGIN_DIR: '/plugins',
		HAPPYVIEW_PROJECT: PROJECT_MOUNT,
		// Nothing installs from the registry here, so HappyView never needs to read it.
		PLUGIN_REGISTRY_URL: 'off',
		SESSION_SECRET: sessionSecret,
		TOKEN_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
		RUST_LOG: 'warn'
	};

	try {
		await docker(
			'run',
			'--detach',
			'--name',
			database,
			'--network',
			'host',
			// The data lives in memory and goes with the container.
			'--tmpfs',
			'/var/lib/postgresql/data',
			'--env',
			`PGPORT=${databasePort}`,
			'--env',
			'POSTGRES_USER=happyview',
			'--env',
			`POSTGRES_PASSWORD=${databasePassword}`,
			POSTGRES_IMAGE,
			// Host networking would otherwise put it on every interface.
			'-c',
			'listen_addresses=127.0.0.1',
			// The directory queries' jsonb_array_elements chains plan far above jit_above_cost, so this image's JIT
			// spent seconds compiling getCharts on every call for a few milliseconds of work. Production answers it
			// without that wait.
			'-c',
			'jit=off'
		);

		await waitForPostgres(database, databasePort);

		// Renamed into place, so a HappyView starting beside this one never mounts a half-written file.
		const staged = `${PROJECT_CONFIG}.${name}`;
		await mkdir(dirname(PROJECT_CONFIG), { recursive: true });
		await writeFile(staged, project.config);
		await rename(staged, PROJECT_CONFIG);

		await docker(
			'run',
			'--detach',
			'--name',
			name,
			'--network',
			'host',
			'--volume',
			`${PLUGIN_CACHE}:/plugins:ro`,
			'--volume',
			`${PROJECT}:${PROJECT_MOUNT}:ro`,
			'--volume',
			`${PROJECT_CONFIG}:${PROJECT_MOUNT}/happyview.toml:ro`,
			...Object.entries(env).flatMap(([key, value]) => ['--env', `${key}=${value}`]),
			IMAGE
		);

		await waitForHealth(`${url}/health`, name);

		const admin = await adminSession(url, sessionSecret);

		// Before the scripts, so the dashboard's record scripts find their collections' lexicons, as in production.
		for (const lexicon of project.lexicons) await admin.putLexicon(lexicon);

		const variables = { ROOT_DID: options.rootDid, USERINPUT_SPACE: options.userinputSpace };

		for (const [key, value] of Object.entries(variables)) if (value) await admin.setVariable(key, value);

		const deploy = new HappyViewClient({
			url,
			apiKey: await admin.createKey('deploy', ['scripts:read', 'scripts:manage'])
		});

		await uploadDashboardScripts(deploy, await dashboardScripts());

		return { url, apiKey: await admin.createKey('localnetwork', [...HAPPYVIEW_PERMISSIONS]), stop };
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

	await writeFile(path, bytes);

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

	const send = async (path: string, body?: AdminBody) => {
		const response = await fetch(`${url}${path}`, {
			method: body ? 'POST' : 'GET',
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

		/** A new API key with `permissions`. */
		async createKey(name: string, permissions: string[]): Promise<string> {
			const response = await send('/admin/api-keys', { name, permissions });

			return apiKeyOutput.parse(await response.json()).key;
		}
	};
}

/** What the setup sends: a lexicon, a script variable, or an API key to create. */
type AdminBody =
	| { lexicon_json: LexiconDoc; backfill: boolean }
	| { key: string; value: string }
	| { name: string; permissions: string[] };

/**
 * Waits for Postgres to take connections over TCP. The image's first start runs its setup on a
 * server that only listens on a socket, then restarts it, so a TCP answer means setup is done.
 */
async function waitForPostgres(name: string, port: number): Promise<void> {
	const deadline = Date.now() + 30_000;

	while (Date.now() < deadline) {
		const ready = await docker('exec', name, 'pg_isready', '--host', '127.0.0.1', '--port', String(port)).then(
			() => true,
			() => false
		);

		if (ready) return;
		await sleep(100);
	}

	throw new Error(`Postgres did not take connections within 30s:\n${await docker('logs', '--tail', '20', name)}`);
}

/** Waits for the container `name` to answer `url`, with its last lines of output if it doesn't within 30s. */
export async function waitForHealth(url: string, name: string): Promise<void> {
	const deadline = Date.now() + 30_000;

	while (Date.now() < deadline) {
		const healthy = await fetch(url).then(
			(response) => response.ok,
			() => false
		);

		if (healthy) return;
		await sleep(100);
	}

	throw new Error(`${name} did not answer ${url} within 30s:\n${await docker('logs', '--tail', '20', name)}`);
}

async function freePort(): Promise<number> {
	const server = createServer().listen(0, '127.0.0.1');
	await once(server, 'listening');
	// SAFETY: a server listening on a TCP port reports an AddressInfo.
	const { port } = server.address() as AddressInfo;
	server.close();

	return port;
}

/**
 * Pulls the images HappyView runs in that Docker doesn't have yet. The jobs that start HappyView in CI run it first
 * (`pnpm happyview:pull`), so no test's time goes on a pull.
 */
export async function pullImages(): Promise<void> {
	await checkDocker();

	for (const image of [IMAGE, POSTGRES_IMAGE]) {
		const hasImage = await docker('image', 'inspect', image).then(
			() => true,
			() => false
		);

		if (!hasImage) {
			console.log(`Pulling ${image} (first run only)`);
			await docker('pull', image);
		}
	}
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
