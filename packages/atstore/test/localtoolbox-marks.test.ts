import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MARKS, marksPage, marksStorage } from '../src/listings/localtoolbox-marks.ts';
import { ARTWORK_HOST, PAGE } from '../src/listings/localtoolbox-page.ts';

const { tracks } = PAGE.answers.EXTRACT_TRACKS;

describe('marksStorage', () => {
	const now = Date.parse('2026-11-01T12:00:00Z');
	const { downloaded } = marksStorage(now);

	it('marks some of the tracks downloaded, at the time given', () => {
		expect(Object.keys(downloaded).length).toBeGreaterThan(1);
		expect(Object.keys(downloaded).every((permalink) => tracks.some((t) => t.permalink === permalink))).toBe(true);
		expect(new Set(Object.values(downloaded))).toEqual(new Set(['2026-11-01T12:00:00.000Z']));
	});

	it('expects a mark on each downloaded row, the row with no download, and the player bar', () => {
		expect(MARKS).toBe(Object.keys(downloaded).length + 1 + 1);
	});
});

describe('marksPage', () => {
	let browser: Browser;
	let page: Page;
	const asked: string[] = [];

	beforeAll(async () => {
		browser = await chromium.launch();
		page = await browser.newPage();
		await page.route('**/*', (route) => {
			asked.push(route.request().url());

			return route.abort();
		});
		await page.setContent(marksPage());
	});

	afterAll(async () => {
		await browser.close();
	});

	it('lists every track of the playlist, linked as a playlist page links them', async () => {
		const rows = page.locator('.trackList__item');
		await expect.poll(() => rows.count()).toBe(tracks.length);

		for (const [i, track] of tracks.entries()) {
			const title = rows.nth(i).getByRole('link', { name: track.title });
			expect(await title.getAttribute('href')).toBe(`${track.permalink}?in=halflight/sets/warm-up-october`);
		}
	});

	it('names the playlist and its curator, and plays the first track', async () => {
		await expect.poll(() => page.getByRole('heading', { name: 'warm-up, october' }).count()).toBe(1);
		await expect.poll(() => page.getByRole('heading', { name: /^Halflight/ }).count()).toBe(1);
		const playing = page.locator('.playControls').getByRole('link', { name: tracks[0].title });
		expect(await playing.getAttribute('href')).toBe(tracks[0].permalink);
	});

	it("has every track in the page's hydration, as SoundCloud serves a playlist, one with no download at all", async () => {
		const hydration: Hydration = await page.evaluate('window.__sc_hydration');
		const playlist = hydration.find((entry) => entry.hydratable === 'playlist');
		const served = playlist?.data.tracks ?? [];

		expect(served.map((t) => t.permalink_url)).toEqual(tracks.map((t) => `https://soundcloud.com${t.permalink}`));
		expect(served.every((t) => t.kind === 'track')).toBe(true);

		const none = served.filter((t) => !t.downloadable && !t.purchase_url);
		expect(none.map((t) => t.permalink_url)).toEqual(['https://soundcloud.com/velvet-arcade/night-bus-to-ostend']);
		expect(marksStorage(0).downloaded).not.toHaveProperty('/velvet-arcade/night-bus-to-ostend');
	});

	it('asks for nothing but artwork', () => {
		expect(asked.length).toBeGreaterThan(tracks.length);
		expect(asked.filter((url) => !url.startsWith(ARTWORK_HOST))).toEqual([]);
	});
});

// Helpers

/** The page's `window.__sc_hydration`, as far as these tests read it. */
type Hydration = {
	hydratable: string;
	data: { tracks?: { kind: string; permalink_url: string; downloadable: boolean; purchase_url: string | null }[] };
}[];
