import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { browserImage, emulated, pinnedImage } from './screens-browser.ts';

describe('browserImage', () => {
	// It throws when screens-browser.json pins another version than the one installed, so a Playwright upgrade that
	// leaves the pin behind fails here.
	it("pulls the installed Playwright's image from GitHub's copy, by the digest the pin names", () => {
		expect(browserImage().image).toMatch(/^ghcr\.io\/cutenode\/playwright@sha256:[0-9a-f]{64}$/);
	});

	it('refuses a pin of another version, and says how to move it', () => {
		const pin = { source: 'mcr.microsoft.com/playwright:v1.64.1-noble', digest: 'sha256:a', mirror: 'm' };

		expect(() => pinnedImage('1.66.0', pin)).toThrow(
			/Playwright is 1\.66\.0, but .*pins mcr\.microsoft\.com\/playwright:v1\.64\.1-noble.*web-browser-mirror\.yml/
		);
		expect(pinnedImage('1.64.1', pin)).toBe('m@sha256:a');
	});
});

describe('emulated', () => {
	it('runs the amd64 browser natively on an x64 machine, as on CI', () => {
		expect(emulated('x64')).toBe(false);
	});

	it.each(['arm64', 'arm', 'ia32', 'riscv64'])('emulates it on %s', (arch) => {
		expect(emulated(arch)).toBe(true);
	});
});

describe('on an arm64 machine', () => {
	const { arch } = process;

	afterEach(() => {
		Object.defineProperty(process, 'arch', { value: arch });
		vi.unstubAllEnvs();
		vi.restoreAllMocks();
		vi.resetModules();
	});

	// Without the pinned browser, `.storybook/screens.setup.ts` takes no screenshot, so a story whose reference
	// differs, or that has none yet, can't fail there.
	it('starts no browser, compares nothing and says why, even with Docker running', async () => {
		Object.defineProperty(process, 'arch', { value: 'arm64' });
		vi.stubEnv('SCREENS_BROWSER', undefined);
		vi.resetModules();
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

		const { PINNED } = await import('./screens-browser.ts');
		const { default: setup } = await import('./screens-browser.setup.ts');
		const here = fileURLToPath(new URL('screens-browser.setup.ts', import.meta.url));

		expect(PINNED).toBe(false);
		await expect(
			setup({
				name: 'storybook',
				vitest: { projects: [{ name: 'storybook (chromium)', config: { globalSetup: [here] } }] }
			})
		).resolves.toBeUndefined();
		expect(warn.mock.calls).toEqual([
			[
				"Stories: Docker would emulate their linux/amd64 browser on this arm64 machine, so their play tests run here and their screenshots aren't compared"
			]
		]);
	});
});
