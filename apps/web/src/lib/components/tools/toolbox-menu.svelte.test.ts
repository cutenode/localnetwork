import { page, userEvent } from 'vitest/browser';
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

		await pad('Downloader').hover();
		vi.advanceTimersByTime(DWELL - 1);
		const early = loaded('Downloader');
		vi.advanceTimersByTime(1);

		expect(early).toBe(false);
		await expect.poll(() => loaded('Downloader')).toBe(true);
	});

	it('loads nothing for a pad the pointer only passes over', async () => {
		await render(ToolboxMenu, { cues });

		await pad('Downloader').hover();
		vi.advanceTimersByTime(DWELL / 2);
		await userEvent.unhover(pad('Downloader'));
		vi.advanceTimersByTime(DWELL);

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
