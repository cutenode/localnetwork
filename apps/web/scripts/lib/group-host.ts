import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { checkDocker, docker, waitForHealth } from './happyview.ts';

/**
 * The group-host commit Local Network runs (docs/adr/0022). No release image is this commit, and release images are
 * linux/amd64 only, so this builds it.
 */
const COMMIT = '5d2e5d41437ce112ea5bbcbf0f6baaa3c20ec92d';

/** Built here from that commit's Dockerfile and never pushed anywhere. */
const IMAGE = `group-host:${COMMIT}`;

export type GroupHost = { url: string; stop(): Promise<void> };

/**
 * Runs group-host in Docker for development, over the local PLC and PDS: host networking so it reaches them, on
 * `http`, which it takes to mean a network of test servers, and with rate limits off since every caller is ours. Its
 * data lives in the container, which `stop()` removes. Resolves once `/xrpc/_health` answers.
 */
export async function startGroupHost(options: { plcUrl: string; pdsUrl: string; port: number }): Promise<GroupHost> {
	await buildImage();

	const name = `localnetwork-group-host-${randomBytes(4).toString('hex')}`;
	const url = `http://localhost:${options.port}`;
	const remove = () => execFileSync('docker', ['rm', '--force', name], { stdio: 'ignore' });
	// The container outlives this process, so an exit that skips stop() removes it too.
	process.once('exit', remove);

	const stop = async () => {
		remove();
		process.off('exit', remove);
	};

	const env = {
		PORT: String(options.port),
		PUBLIC_URL: url,
		PLC_URL: options.plcUrl,
		DID_WEB_SCHEME: 'http',
		// The dev PDS resolves its own `.test` handles.
		HANDLE_RESOLVERS: options.pdsUrl,
		SIGNUP_PDS: options.pdsUrl,
		RATE_LIMITS: 'off',
		RUST_LOG: 'warn'
	};

	try {
		await docker(
			'run',
			'--detach',
			'--name',
			name,
			'--network',
			'host',
			...Object.entries(env).flatMap(([key, value]) => ['--env', `${key}=${value}`]),
			IMAGE
		);

		await waitForHealth(`${url}/xrpc/_health`, name);

		return { url, stop };
	} catch (error) {
		await stop().catch(() => undefined);
		throw error;
	}
}

/**
 * Builds the image from the pinned commit unless Docker has it. BuildKit's cache mounts in the Dockerfile keep cargo's
 * registry and target between builds, so only the first one compiles everything.
 */
async function buildImage(): Promise<void> {
	await checkDocker();

	const hasImage = await docker('image', 'inspect', IMAGE).then(
		() => true,
		() => false
	);

	if (hasImage) return;

	console.log(`Building group-host at ${COMMIT.slice(0, 8)} (first run only, a few minutes)`);

	const build = spawn(
		'docker',
		[
			'build',
			'--tag',
			IMAGE,
			'--build-arg',
			`GROUP_HOST_COMMIT=${COMMIT}`,
			`https://github.com/bluesky-social/group-host.git#${COMMIT}`
		],
		{ stdio: 'inherit' }
	);

	const [code] = await once(build, 'exit');

	if (code !== 0) throw new Error(`docker build of group-host exited with ${code}`);
}
