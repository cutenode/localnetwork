import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { connect } from 'node:net';
import { fileURLToPath } from 'node:url';
import type { TestProject } from 'vitest/node';
import { pullMissingImages } from '../../../tools/docker/pull.ts';
import {
	BROWSER_PLATFORM,
	browserImage,
	EMULATED,
	NAME,
	NPM_CACHE,
	PINNED,
	SCREENS_BROWSER_PORT
} from './screens-browser.ts';

// The story projects' global setup, which starts the stories' browser (screens-browser.ts) for a run and stops it
// after. It's a module apart from screens-browser.ts, which Vite's config imports, so the config doesn't load
// tools/docker: the web app's Docker image builds with that config, and its build context has no tools/
// (.dockerignore).

/** The label that says which process started the container: it alone removes it. */
const OWNER = 'localnetwork.screens-browser.owner';

const docker = (...args: string[]) => execFileSync('docker', args, { encoding: 'utf8', stdio: 'pipe' });

/** Whether the server in the container says it's listening. */
const listening = () => {
	try {
		// run-server prints its address once it listens.
		return docker('logs', NAME).includes('ws://');
	} catch {
		return false;
	}
};

/** Whether this machine reaches the server through its published port, which can open a moment after the server in
 *  the container says it listens, and a run that connected in between was refused. */
const reachable = () =>
	new Promise<boolean>((resolve) => {
		const socket = connect(SCREENS_BROWSER_PORT, '127.0.0.1');

		socket.once('connect', () => {
			socket.destroy();
			resolve(true);
		});
		socket.once('error', () => resolve(false));
	});

/** The process that started this checkout's container, if there is one. */
const owner = () => {
	try {
		return Number(docker('inspect', '--format', `{{index .Config.Labels "${OWNER}"}}`, NAME).trim());
	} catch {
		return undefined;
	}
};

const alive = (pid: number) => {
	// No label (0 or NaN): not ours to keep. Signalling 0 would reach this whole process group.
	if (!(pid > 0)) return false;

	try {
		process.kill(pid, 0);

		return true;
	} catch (error) {
		// SAFETY: process.kill throws a system error with its code. EPERM: it's there, run by someone else.
		return (error as NodeJS.ErrnoException).code === 'EPERM';
	}
};

/** What the setup reads of the project it runs for (a TestProject): its name, and the run's projects' names and global
 *  setups. */
type StoryProject = Pick<TestProject, 'name'> & {
	vitest: { projects: readonly { name: string; config: { globalSetup: readonly string[] } }[] };
};

export default async function setup(project: StoryProject) {
	if (process.env.SCREENS_BROWSER) return;

	if (!PINNED) {
		// Each story project runs this setup, and the run's first of them says why for all. The run lists the
		// projects by their browser's, `storybook (chromium)` for `storybook`.
		const here = fileURLToPath(import.meta.url);
		const first = project.vitest.projects.find(({ config }) => config.globalSetup.includes(here));

		if (first?.name.replace(/ \(.*\)$/, '') === project.name)
			console.warn(
				`Stories: ${EMULATED ? `Docker would emulate their ${BROWSER_PLATFORM} browser on this ${process.arch} machine` : "Docker isn't running"}, so their play tests run here and their screenshots aren't compared`
			);

		return;
	}

	const { version, image: from } = browserImage();
	const running = owner();
	// Another story project's setup in this run, or another run in this checkout, started it: use it, and leave it
	// to them to remove. One whose run was killed before it could clean up is replaced.
	const shared = running !== undefined && alive(running);

	if (running !== undefined && !shared) docker('rm', '--force', NAME);

	// The image is pulled once (CI pulls it before the tests, `pnpm screens-browser:pull`), and here first, so the wait
	// for the server below doesn't count the download.
	if (!shared) await pullMissingImages([from], { platform: BROWSER_PLATFORM });

	// The container lives as long as this process's pipe to its stdin (attached alone, so the server's output stays in
	// `docker logs`): when the pipe closes, at the end of the run or when this process dies however it dies, `cat`
	// ends, and with it the container. A teardown alone left it running whenever the run was killed (LOC-1706).
	// `run-server` doesn't read its stdin, so it doesn't see it close.
	const browser = shared
		? undefined
		: spawn(
				'docker',
				[
					'run',
					'--rm',
					'--interactive',
					'--attach',
					'stdin',
					'--name',
					NAME,
					'--label',
					`${OWNER}=${process.pid}`,
					'--platform',
					BROWSER_PLATFORM,
					'--init',
					'--volume',
					`${NPM_CACHE}:/root/.npm/_cacache`,
					// Published on this machine's 127.0.0.1 only, so nothing else on the LAN reaches it. Docker Desktop on a
					// Mac doesn't share the host's network, so the page reaches the dev server through the test run's own
					// connection instead (`exposeNetwork` in vite.config.ts).
					'--publish',
					`127.0.0.1:${SCREENS_BROWSER_PORT}:${SCREENS_BROWSER_PORT}`,
					from,
					'sh',
					'-c',
					// `--unsafe` takes the launch options the test run sends, SCREENS_BROWSER_ARGS among them: without it,
					// `run-server` drops a client's args and Chromium ran without them.
					`npx --yes playwright@${version} run-server --port ${SCREENS_BROWSER_PORT} --host 0.0.0.0 --unsafe & exec cat > /dev/null`
				],
				{ stdio: ['pipe', 'ignore', 'inherit'] }
			);

	const stopped = browser && once(browser, 'exit');
	const ended = () => browser !== undefined && (browser.exitCode !== null || browser.signalCode !== null);

	const stop = async () => {
		if (!ended()) browser?.stdin?.end();
		await stopped;
	};

	// The server takes a few seconds to start.
	const started = Date.now();

	while (!(listening() && (await reachable()))) {
		if (Date.now() - started > 120_000 || ended()) {
			// A container left behind would be taken for this checkout's next run's, so the one started here goes.
			await stop();

			throw new Error(`the stories' browser (${from}) didn't start`);
		}

		await new Promise((r) => setTimeout(r, 250));
	}

	if (shared) return;

	return stop;
}
