import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	applyColorScheme,
	COLOR_SCHEME_COOKIE,
	COLOR_SCHEMES,
	drawnLight,
	sweepIn
} from '@localnetwork/ui/color-scheme.ts';

const cookie = () => document.cookie.split('; ').find((pair) => pair.startsWith(`${COLOR_SCHEME_COOKIE}=`));

/** The system's setting, as `prefers-color-scheme` answers it. */
const systemIs = (light: boolean) => vi.stubGlobal('matchMedia', () => ({ matches: light }));

afterEach(() => {
	vi.unstubAllGlobals();
	document.cookie = `${COLOR_SCHEME_COOKIE}=; path=/; max-age=0`;
});

describe('applyColorScheme', () => {
	it('swaps the mode class on the page and keeps a pick in the cookie', () => {
		const root = document.createElement('html');
		root.className = 'auto';

		applyColorScheme('light', root);
		expect([...root.classList]).toEqual(['light']);
		expect(cookie()).toBe(`${COLOR_SCHEME_COOKIE}=light`);

		applyColorScheme('dark', root);
		expect([...root.classList]).toEqual(['dark']);
		expect(cookie()).toBe(`${COLOR_SCHEME_COOKIE}=dark`);
	});

	it('forgets the pick when the page goes back to matching the system', () => {
		const root = document.createElement('html');
		applyColorScheme('light', root);

		applyColorScheme('auto', root);
		expect([...root.classList]).toEqual(['auto']);
		expect(cookie()).toBeUndefined();
	});
});

describe('drawnLight', () => {
	const rootIn = (scheme: string) => Object.assign(document.createElement('html'), { className: scheme });

	it('is light when Light was picked, whatever the system says', () => {
		systemIs(false);
		expect(drawnLight(rootIn('light'))).toBe(true);
	});

	it('is dark when Dark was picked, whatever the system says', () => {
		systemIs(true);
		expect(drawnLight(rootIn('dark'))).toBe(false);
	});

	it("follows the system's setting when nothing was picked", () => {
		systemIs(true);
		expect(drawnLight(rootIn('auto'))).toBe(true);
		systemIs(false);
		expect(drawnLight(rootIn('auto'))).toBe(false);
	});
});

describe('sweepIn', () => {
	const root = document.documentElement;

	afterEach(() => root.classList.remove(...COLOR_SCHEMES));

	it('lands on the last pick when a second pick cuts the first sweep short', async () => {
		const from = { x: 40, y: 40 };

		await Promise.all([sweepIn(() => applyColorScheme('light'), from), sweepIn(() => applyColorScheme('green'), from)]);

		expect([...root.classList]).toEqual(['green']);
	});
});
