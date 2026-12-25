import { defineConfig, devices } from '@playwright/test';
import { APP_PORT, PDS_PORT, PLC_PORT } from './tests/ports.ts';

/**
 * End-to-end tests run against an isolated local atproto network (PLC + a
 * spaces-enabled PDS on non-default ports) and a dev server wired to it.
 */
export default defineConfig({
	testDir: 'tests/e2e',
	testMatch: '**/*.e2e.ts',
	fullyParallel: false,
	workers: 1,
	// A stray test.only would quietly skip every other e2e test in CI.
	forbidOnly: !!process.env.CI,
	// One retry on CI, for the failed attempt's trace. A test that passes on it still fails the run: it's flaky.
	retries: process.env.CI ? 1 : 0,
	failOnFlakyTests: true,
	reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
	timeout: 60_000,
	use: {
		baseURL: `http://127.0.0.1:${APP_PORT}`,
		trace: 'retain-on-failure',
		screenshot: 'only-on-failure',
		// One locale and time zone, whatever the machine's, as vite.config.ts pins for Vitest. The server below too.
		locale: 'en-US',
		timezoneId: 'UTC'
	},
	// Pull requests run Chromium and the Pixel 7 (`--project chromium`, `--project android`), a job each; the rest run
	// weekly, a job a project (web-scheduled.yml).
	projects: [
		{ name: 'chromium', use: { ...devices['Desktop Chrome'] } },
		{ name: 'firefox', use: { ...devices['Desktop Firefox'] } },
		{ name: 'webkit', use: { ...devices['Desktop Safari'] } },
		{ name: 'android', use: { ...devices['Pixel 7'] } },
		{ name: 'iphone', use: { ...devices['iPhone 14'] } }
	],
	webServer: {
		command: 'tsx scripts/dev-network.ts --app',
		// Ready once HappyView has the demo records and the app answers. Before that a page would show
		// them missing, and the app and the browser each keep that answer for a minute (LOC-1372).
		wait: { stdout: /HappyView has the demo DJ records/ },
		timeout: 180_000,
		reuseExistingServer: false,
		// Let the network script stop its child dev server instead of being SIGKILLed.
		gracefulShutdown: { signal: 'SIGTERM', timeout: 10_000 },
		stdout: 'ignore',
		stderr: 'pipe',
		env: {
			PORT: String(APP_PORT),
			DEV_PLC_PORT: String(PLC_PORT),
			DEV_PDS_PORT: String(PDS_PORT),
			DEV_DB_PATH: 'data/e2e.db',
			DEV_ENV_FILE: '',
			GEOCODER: 'none',
			PHOTON_URL: 'none',
			ACTOR_SEARCH: 'none',
			// The bug report tests post to the stand-in userinput.app space, which is rolled out behind this flag.
			FLAG_OVERRIDES: 'userinputReports=on',
			// The tools' captures as committed files, encoded once, instead of on each request (vite.config.ts).
			CAPTURES: 'committed',
			LOG_LEVEL: 'warn',
			LC_ALL: 'en_US.UTF-8',
			TZ: 'UTC'
		}
	}
});
