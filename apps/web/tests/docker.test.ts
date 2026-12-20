// The image as it's deployed (`pnpm test:docker`, once `docker build -f apps/web/Dockerfile -t
// localnetwork .` from the repo root has built it): an empty volume at /data and its configuration
// in the environment, against the local network `pnpm dev:network` starts (the one the e2e tests
// use).
import { type ChildProcess, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, openSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { checkDocker, docker } from '../scripts/lib/happyview.ts';
import headline from '../src/lib/headline.json' with { type: 'json' };
import { cardPaths, clipPaths } from '../src/lib/server/og/paths.ts';

const ROOT = resolve(import.meta.dirname, '..');

const IMAGE = 'localnetwork';

const NAME = `localnetwork-docker-test-${process.pid}`;

// DOCKER_TEST_PORT moves the app off 3000 when something else listens there, which would answer /healthz in its place.
const PORT = process.env.DOCKER_TEST_PORT ?? '3000';

const APP = `http://127.0.0.1:${PORT}`;

const work = mkdtempSync(join(tmpdir(), 'localnetwork-docker-'));

let network: ChildProcess | undefined;

beforeAll(async () => {
	await checkDocker();

	// The network writes the app's configuration to DEV_ENV_FILE once its accounts and HappyView are ready.
	const env = join(work, 'env');
	const log = join(work, 'network.log');
	const output = openSync(log, 'w');
	network = spawn(join(ROOT, 'node_modules/.bin/tsx'), ['scripts/dev-network.ts'], {
		cwd: ROOT,
		env: {
			...process.env,
			PORT,
			DEV_PLC_PORT: '2882',
			DEV_PDS_PORT: '2883',
			DEV_DB_PATH: join(work, 'network.db'),
			DEV_ENV_FILE: env
		},
		stdio: ['ignore', output, output]
	});

	for (let waited = 0; !statSync(env, { throwIfNoEntry: false })?.size; waited++) {
		if (network.exitCode !== null) throw new Error(`the network exited:\n${readFileSync(log, 'utf8')}`);

		if (waited === 180) throw new Error("the network didn't start in 3 minutes");
		await sleep(1000);
	}

	// Host networking, so the app reaches the network on 127.0.0.1 as its configuration says. The
	// database goes on the volume, as in production; the SSRF guard has to allow the loopback PDS.
	await docker(
		'run',
		'--detach',
		'--name',
		NAME,
		'--network',
		'host',
		'--env-file',
		env,
		'--env',
		`PORT=${PORT}`,
		'--env',
		'DATABASE_PATH=/data/localnetwork.db',
		'--env',
		'ALLOW_PRIVATE_NETWORK=true',
		'--mount',
		'type=volume,target=/data',
		IMAGE
	);

	const answers = async () => {
		const response = await fetch(`${APP}/healthz`);

		if (!response.ok) throw new Error(`/healthz answered ${response.status}`);
	};

	try {
		await vi.waitFor(answers, { timeout: 60_000, interval: 1000 });
	} catch {
		throw new Error(`the image didn't answer in a minute:\n${await docker('logs', NAME)}`);
	}
}, 300_000);

afterAll(async () => {
	await docker('rm', '--force', '--volumes', NAME).catch(() => undefined);

	if (network && network.exitCode === null) {
		network.kill('SIGTERM');
		await once(network, 'exit');
	}

	rmSync(work, { recursive: true, force: true });
});

beforeEach(({ onTestFailed }) => {
	onTestFailed(async () => console.error(`--- container logs\n${await docker('logs', NAME)}`));
});

it.each([
	['/healthz', '"happyView":"ok"'],
	// The headline's first pair, which the server renders.
	['/', `${headline.verbs[0]} your ${headline.nouns[0]}.`],
	['/@halflight.test', 'Halflight'],
	// The tools' guides come from apps/<tool>/, which only the image's build context brings in. The
	// page names its file, so this holds whatever the guide says (its title is the docs tests').
	['/tools/locallibrary/docs/install', 'apps/locallibrary/docs/install.md']
])('answers %s with 200 and the page', async (path, text) => {
	const response = await fetch(`${APP}${path}`, { redirect: 'manual' });

	expect(response.status).toBe(200);
	expect(await response.text()).toContain(text);
});

// The image runs scripts/db-backup.ts from source. With no bucket set it stops at asking for one,
// which it only gets to once every file it imports is in the image.
it('runs scripts/db-backup.ts', async () => {
	const output = await docker('exec', NAME, 'node', 'scripts/db-backup.ts', 'list').catch(
		(error: Error) => error.message
	);

	expect(output).toContain('Set BACKUP_S3_BUCKET');
});

// The image ships only the files of the font packages that the cards read (scripts/og-fonts.ts).
it('draws the site card from the fonts it ships', async () => {
	const response = await fetch(`${APP}${cardPaths.site}`);

	expect(response.status).toBe(200);
	expect(response.headers.get('content-type')).toBe('image/png');
});

// The image's ffmpeg makes a mix's link-preview clip once its page is viewed: an mp4 players start before it's all
// there, served whole and in ranges.
it("makes a mix's clip with the ffmpeg it ships", async () => {
	const page = await (await fetch(`${APP}/@neon.test/mixes/1`)).text();
	const [, did, cid] = /\/og\/dj\/([^/]+)\/mixes\/1\/([^/]+)\.png/.exec(page) ?? [];
	const clip = `${APP}${clipPaths.mix({ kind: 'dj', did }, 1, cid)}`;

	await expect.poll(async () => (await fetch(clip)).status, { timeout: 60_000, interval: 1000 }).toBe(200);
	const response = await fetch(clip);
	const bytes = new Uint8Array(await response.arrayBuffer());
	const boxes = new TextDecoder('latin1').decode(bytes);

	expect(response.headers.get('content-type')).toBe('video/mp4');
	expect(boxes.indexOf('moov')).toBeLessThan(boxes.indexOf('mdat'));
	expect((await fetch(clip, { headers: { range: 'bytes=0-99' } })).status).toBe(206);

	const file = (await docker('exec', NAME, 'ls', '/data/og-clips')).split('\n').find((name) => name.endsWith('.mp4'));
	// With no output named, ffmpeg describes its input and fails.

	const probe = await docker('exec', NAME, 'ffmpeg', '-hide_banner', '-i', `/data/og-clips/${file}`).catch(
		(error: Error) => error.message
	);

	expect(probe).toMatch(/Video: h264 \(High\).*yuv420p.*1200x630.*24 fps/);
	expect(probe).not.toContain('Audio:');
});

// The image keys rate limits by X-Real-IP (the Dockerfile's ADDRESS_HEADER), the header Railway's edge sets. Every
// request here also sends an X-Forwarded-For with two entries of its own, both new each time, so a limit keyed by
// either entry would never run out.
let spoofs = 0;

const asCaller = async (realIp: string, path: string) => {
	spoofs += 1;

	const response = await fetch(`${APP}${path}`, {
		redirect: 'manual',
		headers: { 'x-real-ip': realIp, 'x-forwarded-for': `203.0.113.${spoofs % 250}, 192.0.2.${spoofs % 250}` }
	});

	return response.status;
};

// A profile address naming no account counts against the caller's profileMisses limit: 30, then one more every 20
// seconds. `did:nope` isn't a DID, so it misses without the app looking anything up.
const MISS = '/@did:nope';

it('gives each caller behind the proxy its own limit, whatever X-Forwarded-For says', async () => {
	// Requests until the first 429, so how many it takes doesn't depend on how fast they go.
	const statuses: number[] = [];

	while (statuses.at(-1) !== 429 && statuses.length < 100) statuses.push(await asCaller('198.51.100.10', MISS));

	expect(statuses.at(-1)).toBe(429);
	expect(await asCaller('198.51.100.11', MISS)).toBe(404);
	// The same caller with new X-Forwarded-For entries: a request is given back only after 20 seconds, far longer
	// than the one request between.
	expect(await asCaller('198.51.100.10', MISS)).toBe(429);
});

// The app notes once per process which proxy headers agree with the key it chose. Every request asCaller makes
// reads the same (X-Real-IP agrees, neither X-Forwarded-For entry does), so the note doesn't depend on which test's
// request came first.
it('notes that only X-Real-IP names the caller it keys by', async () => {
	await asCaller('198.51.100.12', '/');

	const noted = async () => {
		const lines = (await docker('logs', NAME)).split('\n').filter((line) => line.startsWith('{'));

		return lines
			.map((line) => JSON.parse(line))
			.filter((line) => line.clientAddress)
			.map((line) => line.clientAddress);
	};

	await expect.poll(noted).toEqual([{ keyedBy: 'ipv4', sameAs: ['x-real-ip'], forwardedHops: 2 }]);
});
