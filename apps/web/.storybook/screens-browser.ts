import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { connect } from 'node:net';
import { fileURLToPath } from 'node:url';
import type { TestProject } from 'vitest/node';
import { pullMissingImages } from '../../../tools/docker/pull.ts';

/**
 * The browser the stories are drawn and screenshotted in: Playwright's own Linux image, the same
 * Chromium on every x64 machine and in CI, so a story's pixels don't depend on the platform its
 * tests ran on. On an x64 machine with Docker it's started for a run (this module is the story
 * projects' global setup) and stopped after. Anywhere else the stories run in the machine's own
 * Chromium and nothing is compared (see PINNED). With `SCREENS_BROWSER` set to a Playwright
 * `run-server`'s address, that one is used and nothing is started.
 */

// A name and port of this checkout's own, so a run in another worktree neither takes this one's port nor removes
// its browser. Its test gives another key, to start one apart from a story run's.
const checkout = createHash('sha256')
	.update(process.env.SCREENS_BROWSER_CHECKOUT ?? import.meta.dirname)
	.digest('hex');

const NAME = `localnetwork-screens-browser-${checkout.slice(0, 8)}`;

/** Where the browser server listens on this machine. */
export const SCREENS_BROWSER_PORT = 53_000 + (Number.parseInt(checkout.slice(0, 8), 16) % 1000);

export const SCREENS_BROWSER = process.env.SCREENS_BROWSER ?? `ws://127.0.0.1:${SCREENS_BROWSER_PORT}/`;

/** The build CI's runners (amd64) use, so the saved screenshots are drawn by the Chromium that checks them. */
export const BROWSER_PLATFORM = 'linux/amd64';

/** Whether Docker would run BROWSER_PLATFORM's browser emulated on a machine with this CPU (Node's name for it), as on
 *  an arm64 Mac. The CPU it emulates there has no AVX, and Chromium drew some stories a few pixels off CI's (LOC-1719). */
export const emulated = (arch: string) => `linux/${arch === 'x64' ? 'amd64' : arch}` !== BROWSER_PLATFORM;

const EMULATED = emulated(process.arch);

/** Whether there's a pinned browser to draw in: one given, or Docker to run one without emulating it. Without it
 *  the stories run in this machine's Chromium and their screenshots aren't compared, since its pixels aren't CI's. */
export const PINNED =
	Boolean(process.env.SCREENS_BROWSER) ||
	(() => {
		if (EMULATED) return false;

		try {
			execFileSync('docker', ['version'], { stdio: 'ignore', timeout: 10_000 });

			return true;
		} catch {
			return false;
		}
	})();

/** The Chromium flags that keep a screenshot the same from run to run: software WebGL (xterm draws
 *  with it), one device pixel per CSS pixel, no font hinting, sRGB and no audio clock. The page is drawn on the
 *  CPU, since on the (software) GPU a picture or a gradient came out a level off in places, differently each
 *  launch. Each tile is drawn whole: redrawing only a tile's changed part left a curve's edge (a rounded corner,
 *  a circle) a level off, as Skia steps a curve from the top of the area it draws. It's composited on the CPU
 *  too: on the GPU a page taller than 8192 px started over from its top there. The test run sends them with each
 *  launch (vite.config.ts), and the server takes them since it runs with `--unsafe`. */
export const SCREENS_BROWSER_ARGS = [
	// `gc()` for the stories' setup file (vitest.setup.ts), which needs it to keep a long run's page alive.
	'--js-flags=--expose-gc',
	'--use-angle=swiftshader',
	'--enable-unsafe-swiftshader',
	'--force-device-scale-factor=1',
	'--font-render-hinting=none',
	'--force-color-profile=srgb',
	'--disable-gpu-rasterization',
	'--disable-gpu-compositing',
	'--disable-partial-raster',
	'--disable-audio-output'
];

/** npm's download cache, kept between containers: each one installs Playwright's server with npx, which without the
 *  cache downloads it first, and in an emulated container on a busy machine that alone took minutes. Only the
 *  content-addressed cache is shared, which two checkouts' containers can fill at once. It keeps the name the TUI
 *  stories' browser gave it, so caches machines already filled stay in use. `pnpm fixtures:captures` uses it too. */
export const NPM_CACHE = 'locallibrary-tui-browser-npm';

/** The label that says which process started the container: it alone removes it. */
const OWNER = 'localnetwork.screens-browser.owner';

/** The image of the Playwright the tests use: its server and its client must be the same version. */
export const browserImage = () => {
	// SAFETY: it's playwright's own package.json, and every package.json has a version.
	const { version } = createRequire(import.meta.url)('playwright/package.json') as { version: string };

	return { version, image: `mcr.microsoft.com/playwright:v${version}-noble` };
};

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
