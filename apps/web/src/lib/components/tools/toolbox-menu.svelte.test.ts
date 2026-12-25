import { flushSync } from 'svelte';
import { page } from 'vitest/browser';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { capture } from '#lib/testing/tools.ts';
import { localtoolbox } from '#lib/tools/localtoolbox.ts';
import type { Cue } from '#lib/tools/types.ts';
import { DWELL } from './capture-stage.svelte.ts';
import ToolboxMenu from './ToolboxMenu.svelte';
// Which capture is showing is down to the site's classes.
import '../../../routes/layout.css';

// Four of the menu's tools, which it lists in this order.
const names = ['Text', 'Downloads', 'Downloader', 'Artists'];

const cues: Cue[] = names.map((name) => ({ name, line: name, capture: capture(`The ${name} capture`) }));

/** Whether a tool's capture is on the page yet, showing or loading out of sight. */
const loaded = (name: string) =>
	page.getByRole('img', { name: `The ${name} capture`, includeHidden: true }).query() !== null;

const pad = (name: string) => page.getByRole('tab').nth(names.indexOf(name));

/**
 * Moves the pointer onto or off a pad. Not with hover(): with fake timers, Vitest advances them for as long as an
 * element action takes in real time, which on a busy machine is longer than the dwell itself.
 */
const point = (name: string, type: 'pointerenter' | 'pointerleave') =>
	flushSync(() => pad(name).element().dispatchEvent(new PointerEvent(type)));

/** Lets `ms` pass, and the page catch up with what the timers did. */
const wait = (ms: number) => flushSync(() => vi.advanceTimersByTime(ms));

beforeEach(() => {
	vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});

afterEach(() => {
	vi.useRealTimers();
});

describe('ToolboxMenu', () => {
	it("gives each of localtoolbox's cues a row, but the marks shown apart and the menu itself", async () => {
		await render(ToolboxMenu, { cues: localtoolbox.cues });

		expect(page.getByRole('tab').elements()).toHaveLength(
			localtoolbox.cues.filter(({ name }) => name !== 'Marks' && name !== 'Tools').length
		);
	});

	it('loads the capture of a pad the pointer rests on, after a moment', async () => {
		await render(ToolboxMenu, { cues });

		point('Downloader', 'pointerenter');
		wait(DWELL - 1);
		const early = loaded('Downloader');
		wait(1);

		expect(early).toBe(false);
		expect(loaded('Downloader')).toBe(true);
	});

	it('loads nothing for a pad the pointer only passes over', async () => {
		await render(ToolboxMenu, { cues });

		point('Downloader', 'pointerenter');
		wait(DWELL / 2);
		point('Downloader', 'pointerleave');
		wait(DWELL);

		expect(loaded('Downloader')).toBe(false);
	});

	it('loads the captures either side of the picked one once it has loaded', async () => {
		await render(ToolboxMenu, { cues });

		// The first is picked, so its neighbors are the second and, wrapping round, the last.
		await expect.poll(() => ['Downloads', 'Artists'].map(loaded)).toEqual([true, true]);
		expect(loaded('Downloader')).toBe(false);
	});

	it('loads only the picked capture while the browser saves data', async () => {
		Object.defineProperty(navigator, 'connection', { value: { saveData: true }, configurable: true });
		onTestFinished(() => {
			Reflect.deleteProperty(navigator, 'connection');
		});
		await render(ToolboxMenu, { cues });
		await expect.element(page.getByRole('img', { name: 'The Text capture' })).toBeVisible();

		await pad('Downloader').hover();
		vi.advanceTimersByTime(DWELL);

		expect(['Downloads', 'Downloader', 'Artists'].map(loaded)).toEqual([false, false, false]);
	});
});
