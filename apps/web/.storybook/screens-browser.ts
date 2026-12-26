import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';

/**
 * The browser the stories are drawn and screenshotted in: Playwright's own Linux image, the same
 * Chromium on every x64 machine and in CI, so a story's pixels don't depend on the platform its
 * tests ran on. On an x64 machine with Docker it's started for a run (screens-browser.setup.ts is the
 * story projects' global setup) and stopped after. Anywhere else the stories run in the machine's own
 * Chromium and nothing is compared (see PINNED). With `SCREENS_BROWSER` set to a Playwright
 * `run-server`'s address, that one is used and nothing is started.
 */

// A name and port of this checkout's own, so a run in another worktree neither takes this one's port nor removes
// its browser. Its test gives another key, to start one apart from a story run's.
const checkout = createHash('sha256')
	.update(process.env.SCREENS_BROWSER_CHECKOUT ?? import.meta.dirname)
	.digest('hex');

export const NAME = `localnetwork-screens-browser-${checkout.slice(0, 8)}`;

/** Where the browser server listens on this machine. */
export const SCREENS_BROWSER_PORT = 53_000 + (Number.parseInt(checkout.slice(0, 8), 16) % 1000);

export const SCREENS_BROWSER = process.env.SCREENS_BROWSER ?? `ws://127.0.0.1:${SCREENS_BROWSER_PORT}/`;

/** The build CI's runners (amd64) use, so the saved screenshots are drawn by the Chromium that checks them. */
export const BROWSER_PLATFORM = 'linux/amd64';

/** Whether Docker would run BROWSER_PLATFORM's browser emulated on a machine with this CPU (Node's name for it), as on
 *  an arm64 Mac. The CPU it emulates there has no AVX, and Chromium drew some stories a few pixels off CI's (LOC-1719). */
export const emulated = (arch: string) => `linux/${arch === 'x64' ? 'amd64' : arch}` !== BROWSER_PLATFORM;

export const EMULATED = emulated(process.arch);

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
 *  too: on the GPU a page taller than 8192 px started over from its top there. So are 2D canvases: Chromium 160
 *  (Playwright 1.66) put them on the GPU, and the first shot of a page of covers took about four times as long,
 *  past the 5 s `toMatchScreenshot` gives two shots to agree, and held up the shots other workers took meanwhile.
 *  The test run sends them with each launch (vite.config.ts), and the server takes them since it runs with
 *  `--unsafe`. */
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
	'--disable-accelerated-2d-canvas',
	'--disable-partial-raster',
	'--disable-audio-output'
];

/** npm's download cache, kept between containers: each one installs Playwright's server with npx, which without the
 *  cache downloads it first, and in an emulated container on a busy machine that alone took minutes. Only the
 *  content-addressed cache is shared, which two checkouts' containers can fill at once. It keeps the name the TUI
 *  stories' browser gave it, so caches machines already filled stay in use. `pnpm fixtures:captures` uses it too. */
export const NPM_CACHE = 'locallibrary-tui-browser-npm';

/** screens-browser.json: Playwright's image, its index digest, and the copy of it CI and every machine pull. */
export interface BrowserPin {
	source: string;
	digest: string;
	mirror: string;
}

/** The pinned copy of `version`'s image, by digest. A pin of another version's image throws, saying how to move it. */
export const pinnedImage = (version: string, { source, digest, mirror }: BrowserPin) => {
	if (!source.endsWith(`:v${version}-noble`))
		throw new Error(
			`Playwright is ${version}, but .storybook/screens-browser.json pins ${source}: point it at v${version}'s image, with the index digest \`docker buildx imagetools inspect\` prints, and copy it with \`gh workflow run web-browser-mirror.yml --ref <branch>\``
		);

	return `${mirror}@${digest}`;
};

/** The image of the Playwright the tests use: its server and its client must be the same version. */
export const browserImage = () => {
	const require = createRequire(import.meta.url);
	// SAFETY: it's playwright's own package.json, and every package.json has a version.
	const { version } = require('playwright/package.json') as { version: string };
	// Pulled from GitHub's copy, which web-browser-mirror.yml makes on dispatch and when main's pin changes (LOC-1513).
	// Read here, not imported, so Vite's config doesn't load it and a new pin runs only the stories' jobs.
	// SAFETY: it's the pin kept beside this file, three strings.
	const pin = require('./screens-browser.json') as BrowserPin;

	return { version, image: pinnedImage(version, pin) };
};
