import { paraglideVitePlugin } from '@inlang/paraglide-js';
import adapter from '@sveltejs/adapter-node';
import { storybookTest } from '@storybook/addon-vitest/vitest-plugin';
import { enhancedImages } from '@sveltejs/enhanced-img';
import { sveltekit } from '@sveltejs/kit/vite';
import tailwindcss from '@tailwindcss/vite';
import { playwright } from '@vitest/browser-playwright';
import type { BrowserContextOptions } from 'playwright';
import type { Plugin, Rolldown } from 'vite';
import { defineConfig, type TestProjectInlineConfiguration } from 'vitest/config';
import { resolve } from 'node:path';
import { captures, FILES_URL } from './.storybook/captures.ts';
import { stubPlayers } from './.storybook/stub-players.ts';
import { PINNED, SCREENS_BROWSER, SCREENS_BROWSER_ARGS } from './.storybook/screens-browser.ts';
import { SHARED } from './shared-chunk.ts';
import { phone, tallPhone, VIEWPORTS, wide } from './src/lib/testing/viewports.ts';

// Vitest's module cache leaves out a module that calls `import.meta.glob(`, whose output changes when a file the glob
// matches is added or removed, but it misses a typed call (`import.meta.glob<string>(`), so after a new HappyView
// script or guide a test still saw the old list. This leaves out both.
const uncachedGlobs: Plugin = {
	name: 'uncached-globs',
	configureVitest: ({ defineCacheKeyGenerator }) =>
		defineCacheKeyGenerator(({ sourceCode }) => (/import\.meta\.glob\s*[<(]/.test(sourceCode) ? false : undefined))
};

// The modules HappyView gives the TypeScript record and query scripts (happyview/), as Node implementations the server
// tests run them with (src/lib/server/testing/happyview.ts). The scripts' `happyview:*` imports are types only.
const HAPPYVIEW_MODULES = Object.fromEntries(
	['happyview.db', 'happyview.http', 'happyview.sql', 'internal.logging', 'internal.time', 'internal.tids'].map(
		(name) => [name, `${import.meta.dirname}/src/lib/server/testing/happyview-modules/${name.split('.')[1]}.ts`]
	)
);

// The browser test projects inherit the dev server's strictPort, which makes Vitest fail on a taken
// port (63315 and up) instead of moving on, so test runs in two checkouts at once collide.
const BROWSER_TEST_SERVER = { strictPort: false };

// Vite keeps a browser test project's pre-bundled dependencies until the lockfile or this config changes, so a checkout
// whose tests have since reached another package (as the TUI test reached @xterm/xterm) bundles it mid-run and reloads
// every open test, which fails whichever one was starting. Bundling from a fresh scan of the tests each run is what CI
// does anyway, and took no longer.
const BROWSER_TEST_DEPS = { force: true };

// Every test runs in one locale and time zone, whatever the machine's, so a date or number reads the same on a
// laptop as in CI. Node takes them from the environment it starts with, which Vitest gives each test process; the
// browser tests' Chromium takes them from its context. Playwright's e2e tests pin the same (playwright.config.ts).
const TEST_LOCALE = 'en-US';

const TEST_TIME_ZONE = 'UTC';

// A media element's clock follows the audio output, and on a Mac that has stopped, a recording sitting at 0:00 while
// its player says it's playing. Without audio output, Chromium keeps the time itself. `gc()` is for the stories'
// setup file, as in the pinned browser (.storybook/screens-browser.ts).
const browserTests = (contextOptions: BrowserContextOptions = { locale: TEST_LOCALE, timezoneId: TEST_TIME_ZONE }) =>
	playwright({ launchOptions: { args: ['--disable-audio-output', '--js-flags=--expose-gc'] }, contextOptions });

// The page each story's frame sits in. Vitest shrinks a frame that doesn't fit its page, and a screenshot of a shrunk
// frame isn't the story at its size, so the page fits the largest viewport a story can pick, and the 1200×900 Storybook
// gives one that picks none.
const viewports = Object.values(VIEWPORTS).map(({ styles }) => styles);

const PAGE = {
	width: Math.max(1200, ...viewports.map(({ width }) => Number.parseInt(width, 10))),
	height: Math.max(900, ...viewports.map(({ height }) => Number.parseInt(height, 10)))
};

// How far a story's screenshot may stray from its saved one: any pixel of any other colour fails it, with no colour
// tolerance and no allowance per story, except pixels pixelmatch detects as antialiasing (`includeAA: false`). Drawn
// by the same Chromium build everywhere with the same flags (`.storybook/screens-browser.ts`), with its fonts loaded,
// images decoded and animations stopped, a story comes out the same each run but for the odd antialiased edge, such as
// a rounded corner's.
const SCREENSHOTS = { threshold: 0, includeAA: false, allowedMismatchedPixels: 0 };

// The stories files tagged `tui`, and the rest of src's (vite.config.test.ts checks the split). A project loads every
// file it collects, even one whose stories its tags all skip, and after Storybook 11 the 348 files the four projects
// loaded only to skip took about a third of the run (LOC-1581). So the TUI projects collect only theirs, and the others
// everything else. Vitest's exclude takes no negation, so the rest is spelled out as what isn't under src/lib/tui.
const TUI_STORIES = ['src/lib/tui/**'];

const OTHER_STORIES = ['src/*.*', 'src/!(lib)/**', 'src/lib/*.*', 'src/lib/!(tui)/**'];

/** A screenshot's file name: the story's, then its project's without the browser vitest adds to it. */
const shotName = (arg: string, project: string, ext: string) => `${arg}-${project.replace(/ \(.*\)$/, '')}${ext}`;

// Each story renders in a browser, fails on an accessibility violation (.storybook/preview.ts), and after its play test
// is screenshotted and compared with the one saved beside it, in the browser `.storybook/screens-browser.setup.ts`
// starts so it looks the same on every machine. `pnpm test:storybook --update` saves them again. `element` is what to
// screenshot when it isn't the story's own root, and `motion` draws without reduced motion, for stories that play on
// their own.
const storybookProject = (
	name: string,
	options: Parameters<typeof storybookTest>[0],
	{ element, motion = false }: { element?: string; motion?: boolean } = {}
): TestProjectInlineConfiguration => {
	// One device pixel per CSS pixel, one locale and time zone, and reduced motion, so what respects it holds still.
	const contextOptions: BrowserContextOptions = {
		deviceScaleFactor: 1,
		viewport: PAGE,
		locale: TEST_LOCALE,
		timezoneId: TEST_TIME_ZONE,
		reducedMotion: motion ? 'no-preference' : 'reduce'
	};

	return {
		extends: './vite.config.ts',
		plugins: [storybookTest({ configDir: `${import.meta.dirname}/.storybook`, ...options })],
		optimizeDeps: BROWSER_TEST_DEPS,
		server: BROWSER_TEST_SERVER,
		test: {
			name,
			// Storybook's plugin collects the files main.ts names, and keeps this.
			exclude: options?.tags?.include?.includes('tui') ? OTHER_STORIES : TUI_STORIES,
			globalSetup: ['./.storybook/screens-browser.setup.ts'],
			setupFiles: [
				'./.storybook/vitest.setup.ts',
				'./src/lib/testing/console-errors.ts',
				'./.storybook/screens.setup.ts'
			],
			// Without the pinned browser (no Docker, or Docker that would emulate it), this machine's Chromium, and no
			// comparing (`.storybook/screens.setup.ts`).
			provide: { screens: { compare: PINNED, element, captures: FILES_URL } },
			// Storybook's plugin turns the browser API's file writes off unless this asks for them, and they save each
			// screenshot and a failure's actual and diff images. The server listens on localhost only.
			api: { allowWrite: true },
			browser: {
				enabled: true,
				provider: !PINNED
					? browserTests(contextOptions)
					: playwright({
							// The browser in its container reaches this machine's dev server at 127.0.0.1 through Playwright's
							// own connection, so Docker needn't share this machine's network (.storybook/screens-browser.setup.ts).
							connectOptions: { wsEndpoint: SCREENS_BROWSER, exposeNetwork: '<loopback>' },
							launchOptions: { args: SCREENS_BROWSER_ARGS },
							contextOptions
						}),
				// Without the test runner's page around the story: Vitest turns it on off CI (the instance's `headless`
				// doesn't count), and a story drawn inside it isn't the page CI draws, so a screenshot saved here wouldn't
				// match CI's.
				ui: false,
				instances: [{ browser: 'chromium' as const, headless: true }],
				commands: { stubPlayers },
				expect: {
					toMatchScreenshot: {
						comparatorName: 'pixelmatch',
						comparatorOptions: SCREENSHOTS,
						// One per story and project (desktop, phone), whatever platform ran the tests, in a folder per
						// stories file; a failure's actual and diff images too, under Vitest's attachments, which CI
						// uploads, and which would otherwise overwrite the other project's.
						resolveScreenshotPath: ({ root, testFileDirectory, testFileName, arg, ext, project }) =>
							resolve(root, testFileDirectory, '__screenshots__', testFileName, shotName(arg, project.name, ext)),
						resolveDiffPath: ({ root, attachmentsDir, testFileDirectory, testFileName, arg, ext, project }) =>
							resolve(root, attachmentsDir, testFileDirectory, testFileName, shotName(arg, project.name, ext))
					}
				}
			}
		}
	};
};

const TUI_SCREENS = { element: '[data-tui-story]', motion: true };

// A project of tests run in Node, with HappyView's modules (above), the tools' captures as Storybook gets them
// (.storybook/captures.ts), so no test run encodes them (from cold, encoding them took ten seconds before a test that
// imports one could start), and a Postgres for each worker slot, which the test emulator uses (pglite.setup.ts). Its
// tests run in a new order inside each file too, under the same seed as the file order below.
const serverProject = (test: NonNullable<TestProjectInlineConfiguration['test']>): TestProjectInlineConfiguration => ({
	extends: './vite.config.ts',
	plugins: [captures()],
	resolve: { alias: HAPPYVIEW_MODULES },
	test: {
		environment: 'node',
		sequence: { shuffle: true },
		globalSetup: ['./src/lib/server/testing/pglite.setup.ts'],
		...test
	}
});

// Server tests whose work is all CPU, so they run out of time when the other projects' workers and browsers share the
// machine: the HappyView record scripts' properties took at most 1.1 s each alone, and up to 3.5 s, some past the 5 s
// timeout, in the full coverage run (LOC-1156). So did the HappyView parity comparisons, about 0.2 s each alone, 2 s in
// CI's coverage run and over 5 s on a busy Mac (LOC-1528). So did drawing link-preview cards, in resvg's wasm and sharp:
// a press kit's card over a photo took 0.75 s alone and 5.75 s in CI's coverage run (LOC-1541). They run in a project
// of their own once the others are done.
const ALONE = [
	'src/lib/server/happyview/record-scripts.test.ts',
	'scripts/lib/happyview-parity.test.ts',
	'src/lib/server/og/*.test.ts',
	'src/routes/og/**/*.test.ts'
];

// The most a module in the client build's shared group (below) may weigh, and our modules, which
// the group takes with Lucide's icons.
const SHARED_MODULE_SIZE = 4096;

// Ours: src/lib, and the design system's (packages/ui).
const LIB = /[\\/](?:src[\\/]lib|packages[\\/]ui[\\/]src)[\\/]/;

const PARAGLIDE_RUNTIME = /[\\/]src[\\/]lib[\\/]paraglide[\\/]runtime\.js$/;

// The shared group brings a module's imports along with it, whatever their size, so a small
// component that renders a large one puts the large one in every visitor's download (ArtistPage
// brought ArtistSupport, 12 KB). So everything of ours a module imports, all the way down, has to
// be small too. Lucide's index isn't counted: it re-exports every icon, and only the ones used ship.
// Nor is Paraglide's runtime, which every visitor downloads already, so a component that formats a
// date or shows a message can still be shared.
const isSmall = (id: string, ctx: Rolldown.ChunkingContext, seen = new Set<string>()): boolean => {
	const module = ctx.getModuleInfo(id);

	if (seen.has(id) || !module || !LIB.test(id) || PARAGLIDE_RUNTIME.test(id)) return true;
	seen.add(id);

	return (module.code?.length ?? 0) <= SHARED_MODULE_SIZE && module.importedIds.every((dep) => isSmall(dep, ctx, seen));
};

// A route's own files, which SvelteKit loads as the route's nodes. The root layout and error page load on every page.
const ROUTE_NODE = /[\\/]src[\\/]routes[\\/](?:.*[\\/])?\+(?:page|layout|error)(?:@[^.]*)?\.svelte$/;

const ROOT_NODE = /[\\/]src[\\/]routes[\\/]\+(?:layout|error)\.svelte$/;

// The route nodes that import `id`, however far up.
const nodesUsing = (id: string, ctx: Rolldown.ChunkingContext, nodes = new Set<string>(), seen = new Set<string>()) => {
	if (seen.has(id)) return nodes;
	seen.add(id);

	if (ROUTE_NODE.test(id)) nodes.add(id);

	for (const importer of ctx.getModuleInfo(id)?.importers ?? []) nodesUsing(importer, ctx, nodes, seen);

	return nodes;
};

// The shared file goes to every visitor, so it takes what every page loads anyway (anything a root node imports) and
// what three or more nodes use. Something only one or two use stays with them. Icons are counted by the bundler
// instead (the icons group below): every icon's importer is Lucide's index, which every page that shows one imports.
const isShared = (id: string, ctx: Rolldown.ChunkingContext) => {
	const nodes = [...nodesUsing(id, ctx)];

	return (
		(nodes.length >= 3 || nodes.some((node) => ROOT_NODE.test(node))) &&
		(ctx.getModuleInfo(id)?.importedIds.every((dep) => isSmall(dep, ctx)) ?? false)
	);
};

export default defineConfig({
	plugins: [
		uncachedGlobs,
		// The message functions and locale runtime in src/lib/paraglide, from messages/ (project.inlang/paraglide.config.ts).
		paraglideVitePlugin({ project: './project.inlang' }),
		tailwindcss(),
		// The e2e tests' dev server (playwright.config.ts) takes the tools' captures as committed files: vite-imagetools'
		// dev server encodes a capture again on every request, which took up to 3.7 s each on CI (LOC-1598).
		process.env.CAPTURES === 'committed' && captures(),
		// `?enhanced` images: AVIF and WebP at each width, with their size set so nothing shifts as they load.
		enhancedImages(),
		sveltekit({
			adapter: adapter({ precompress: true }),
			compilerOptions: {
				// Force runes mode for the project, except for libraries. Can be removed in svelte 6.
				runes: ({ filename }) => (filename.split(/[/\\]/).includes('node_modules') ? undefined : true)
			},
			csp: {
				mode: 'auto',
				directives: {
					'default-src': ['self'],
					// Mixcloud's and SoundCloud's widget APIs, loaded when someone opens one of their players.
					'script-src': ['self', 'https://widget.mixcloud.com', 'https://w.soundcloud.com'],
					'style-src': ['self', 'unsafe-inline'],
					// cdn.bsky.app: the avatars in account suggestions (src/lib/server/actor-search.ts).
					'img-src': ['self', 'data:', 'blob:', 'https://cdn.bsky.app'],
					'font-src': ['self'],
					'connect-src': ['self'],
					// Recordings the set player plays: DJs' own (/media/audio), plyr.fm's CDN, and archive.org downloads,
					// which redirect to a numbered host in its US or Canadian data centre (dn721502.ca.archive.org).
					'media-src': [
						'self',
						'https://audio.plyr.fm',
						'https://archive.org',
						'https://*.us.archive.org',
						'https://*.ca.archive.org'
					],
					'frame-src': [
						'https://w.soundcloud.com',
						'https://www.mixcloud.com',
						'https://player-widget.mixcloud.com',
						'https://bandcamp.com',
						'https://www.youtube-nocookie.com',
						'https://plyr.fm'
					],
					'frame-ancestors': ['none'],
					'form-action': ['self', 'http:', 'https:'],
					'base-uri': ['self'],
					'object-src': ['none']
				}
			}
		})
	],
	// Fonts stay files. Vite inlines assets under 4 KB as data URLs, which the CSP's font-src blocks
	// (JetBrains Mono's Cyrillic Extended subset is that small).
	build: { assetsInlineLimit: (file) => (file.endsWith('.woff2') ? false : undefined) },
	environments: {
		client: {
			build: {
				rolldownOptions: {
					output: {
						// The small components and icons that pages share go out as one file. Split by which
						// pages use them, they were a file each (twenty-odd requests of under 1 KB per page,
						// which an HTTP/1.1 browser fetches six at a time). isShared says what goes in it, and the
						// icons three or more pages show are one more file.
						codeSplitting: {
							groups: [
								{
									name: (id, ctx) => (isShared(id, ctx) ? 'shared' : null),
									test: SHARED,
									maxModuleSize: SHARED_MODULE_SIZE
								},
								{ name: 'icons', test: /@lucide/, minShareCount: 3 }
							]
						}
					}
				}
			}
		}
	},
	// Under Vite, `#lexicon-files` and `#notification-kinds` bundle their folders in. Node (the tsx scripts) resolves
	// them through package.json to loaders that read the same files from disk, since tsx has no `import.meta.glob`.
	resolve: {
		alias: {
			'#lexicon-files': `${import.meta.dirname}/src/lib/server/atproto/lexicon-files.ts`,
			'#notification-kinds': `${import.meta.dirname}/src/lib/server/notifications/kind-files.ts`
		}
	},
	server: { host: '127.0.0.1', port: Number(process.env.PORT ?? 5173), strictPort: true },
	preview: { host: '127.0.0.1', port: 4173 },
	test: {
		// Vitest's module cache defaults to the workspace root's node_modules, shared with localtoolbox's run.
		// lefthook's pre-push runs both at once, and one's clean-up then fails the other with ENOTEMPTY.
		fsModuleCachePath: `${import.meta.dirname}/node_modules/.vitest-cache`,
		// Every browser test worker is a Chromium of its own, and Vitest's default is one per core but one
		// (fourteen on a 15-core Mac), so a few checkouts testing at once open dozens. Three is CI's default on
		// its 4-core runners, and locally the suites ran no slower with it. Vitest sizes one pool for projects
		// that run together, so the cap is set here for all of them rather than on the browser projects.
		maxWorkers: 3,
		// Test files in a new order each run, whichever projects run, so a file that leans on what an earlier one left
		// behind fails on the pull request that adds it. Vitest orders files with this config's sequencer only, so the
		// projects can't set it; the server project also shuffles the tests inside each file. The run prints its seed,
		// and `--sequence.seed <seed>` replays that order.
		sequence: { shuffle: { files: true } },
		env: { LC_ALL: 'en_US.UTF-8', TZ: TEST_TIME_ZONE },
		expect: { requireAssertions: true },
		tags: [
			{
				name: 'large',
				description:
					'Runs the HappyView scripts over the longest records or a thousand-odd of them, or axe over every guide, whose wall time coverage multiplies, so test:coverage leaves it to pnpm test',
				// No deadline for these tests, which a busy machine stretches past the 5s default.
				timeout: 0
			}
		],
		coverage: {
			provider: 'v8',
			// For packages/ui, outside this folder.
			allowExternal: true,
			include: [
				'src/lib/**/*.{ts,svelte}',
				// The design system, whose tests and stories are the site's (packages/ui).
				'../../packages/ui/src/**/*.{ts,svelte}',
				// The HappyView project's scripts, which the server tests run through FakeHappyView.
				'happyview/src/**/*.ts',
				'src/routes/**/+*.server.ts',
				'src/routes/**/+server.ts',
				'src/hooks.client.ts',
				'src/hooks.server.ts'
			],
			// The tests, their harness (fakes and request builders that only tests import), stories and types, the
			// generated lexicon types and Paraglide's generated messages and runtime included.
			exclude: [
				'src/lib/server/testing/**',
				'src/lib/testing/**',
				// HappyView runs these (`pnpm happyview:test`), not Vitest, and only they use the testing helpers.
				'happyview/src/**/*.test.ts',
				'happyview/src/lib/*-testing.ts',
				'src/lib/**/*.{test,spec}.ts',
				'src/lib/**/*.svelte.{test,spec}.ts',
				'src/lib/**/*.stories.svelte',
				'src/lib/**/types.ts',
				'src/lib/lexicons/**',
				'src/lib/paraglide/**'
			],
			// CI's coverage report reads the summary, and json for each changed file's uncovered lines.
			reporter: ['text', 'html', 'lcov', 'json-summary', 'json'],
			thresholds: { lines: 99.9, functions: 99.7, statements: 99.6, branches: 95.7 }
		},
		projects: [
			serverProject({
				name: 'server',
				include: ['src/**/*.{test,spec}.ts', 'scripts/**/*.{test,spec}.ts', '.storybook/*.test.ts', '*.test.ts'],
				exclude: ['src/**/*.svelte.{test,spec}.ts', ...ALONE]
			}),
			// Vitest runs a higher group order after the lower ones finish, the integration tests last of all
			// (`fileParallelism: false` puts them in a group after every numbered one).
			serverProject({
				name: 'server-alone',
				include: ALONE,
				sequence: { shuffle: true, groupOrder: 1 },
				// Two files at a time. With three on CI's 4-core runners, the link-preview tests took 126 to 138 s in all and 17
				// to 25 of them over 1.5 s; with two, 106 s and 9 (LOC-1633).
				maxWorkers: 2
			}),
			{
				extends: './vite.config.ts',
				// As in serverProject.
				plugins: [captures()],
				// Pre-bundled up front so a test importing them doesn't trigger a mid-run reload.
				optimizeDeps: { ...BROWSER_TEST_DEPS, include: ['zod', 'fast-check'] },
				server: BROWSER_TEST_SERVER,
				test: {
					name: 'client',
					browser: {
						enabled: true,
						provider: browserTests(),
						instances: [{ browser: 'chromium', headless: true }]
					},
					include: ['src/**/*.svelte.{test,spec}.ts'],
					exclude: ['src/lib/server/**'],
					setupFiles: ['./src/lib/testing/console-errors.ts']
				}
			},
			{
				extends: './vite.config.ts',
				resolve: { alias: HAPPYVIEW_MODULES },
				test: {
					name: 'integration',
					environment: 'node',
					include: ['tests/integration/**/*.test.ts'],
					testTimeout: 120_000,
					hookTimeout: 180_000,
					fileParallelism: false
				}
			},
			{
				extends: './vite.config.ts',
				// Builds the app (`pnpm test:build`), so it stays out of runs with the client tests, whose
				// dev server a rebuild would reload.
				test: { name: 'build', environment: 'node', include: ['tests/build.test.ts'] }
			},
			{
				extends: './vite.config.ts',
				// Starts the Docker image (`pnpm test:docker`), which has to be built first, so it stays out
				// of the other runs.
				test: { name: 'docker', environment: 'node', include: ['tests/docker.test.ts'] }
			},
			storybookProject('storybook', { tags: { exclude: ['tui'] } }),
			// Every story again at a phone's width, unless it's tagged `desktop-only`: one that pins a wider width (the
			// story-desktop-only ast-grep rule), which would only be drawn again, or one with why beside it (LOC-1870).
			storybookProject('storybook-phone', { initialGlobals: phone, tags: { exclude: ['desktop-only', 'tui'] } }),
			// The TUI's stories (tagged `tui`), each screenshotted as its terminal, without reduced motion, which would keep a
			// moving one's player from starting (src/lib/tui/Cast.svelte). Wide enough for a 160 column widget whole, so
			// its screenshot takes in every column; on a phone, a tall one, so a long widget is drawn whole.
			storybookProject('storybook-tui', { tags: { include: ['tui'] }, initialGlobals: wide }, TUI_SCREENS),
			storybookProject('storybook-tui-phone', { tags: { include: ['tui'] }, initialGlobals: tallPhone }, TUI_SCREENS)
		]
	}
});
