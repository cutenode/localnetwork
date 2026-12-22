import { page } from 'vitest/browser';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import type { EventPageView } from '#lib/events.ts';
import { EVENT_STATUS } from '#lib/shows.ts';
import { loadFonts } from '#lib/testing/fonts.ts';
import { PAGE_META } from '#lib/testing/page-meta.ts';
import VenuePage from '../../routes/venue/[key]/[[name]]/+page.svelte';
import EventPage from './EventPage.svelte';
import MixList from './MixList.svelte';
// Shapes and sizes come from the site's stylesheet, so the tests lay out with it.
import '../../routes/layout.css';

const covers = () => [...document.querySelectorAll('canvas[data-cover]')].map((cover) => cover.getBoundingClientRect());

beforeEach(loadFonts);

afterEach(() => page.viewport(414, 896));

describe('thumbnails', () => {
	it('puts each mix beside its square cover, with Play on it', async () => {
		await render(MixList, {
			mixes: [
				{ title: 'Tidal Hours', url: 'https://soundcloud.com/neon/tidal-hours' },
				{ title: 'Warm-up', url: 'https://neon.example/warm-up' }
			]
		});

		await expect.element(page.getByRole('button', { name: 'Play Tidal Hours' })).toBeVisible();
		const shown = covers();
		expect(shown.map(({ width, height }) => [width, height])).toEqual([
			[64, 64],
			[64, 64]
		]);
		const [first] = shown;
		const play = page.getByRole('button', { name: 'Play Tidal Hours' }).element().getBoundingClientRect();
		expect(play.left).toBeGreaterThan(first.left);
		expect(play.right).toBeLessThan(first.right);
		expect(play.top).toBeGreaterThan(first.top);
		expect(play.bottom).toBeLessThan(first.bottom);
	});

	it("stands a venue's square cover in for the picture it doesn't have", async () => {
		const venue = {
			name: 'Tresor',
			address: { country: 'DE', locality: 'Berlin', street: 'Köpenicker Str. 70' },
			geo: null
		};

		const data = {
			viewer: null,
			pendingRequests: 0,
			meta: PAGE_META,
			venue,
			credits: [],
			events: [],
			unreadable: { names: [], others: 0 },
			dashboard: []
		};

		await render(VenuePage, { data, params: { key: '3tresor', name: 'tresor' }, form: null });

		await expect.element(page.getByRole('heading', { level: 1, name: 'Tresor' })).toBeVisible();
		expect(covers().map(({ width, height }) => [width, height])).toEqual([[80, 80]]);
	});
});

describe('text on a cover', () => {
	const event: EventPageView = {
		name: 'Winter Opening',
		startsAt: '2026-12-05T23:00:00+01:00',
		status: EVENT_STATUS.scheduled,
		rkey: '3mwinter',
		audience: 'public',
		venue: null,
		timeZone: 'Europe/Berlin',
		confirmed: false,
		neverConfirmed: false,
		lineup: [],
		media: []
	};

	const party = { name: 'Night Shift', href: '/party/3lzparty/night-shift' };

	const title = () => page.getByRole('heading', { level: 1 }).element();

	const px = (element: Element) => Number.parseFloat(getComputedStyle(element).fontSize);

	it('takes the same share of the cover on a phone and a desktop', async () => {
		await page.viewport(390, 844);
		await render(EventPage, { event, party, status: 'listed', version: 'bafyreiopened' });
		await expect.element(title()).toBeVisible();
		const date = page.getByText('Sat 5 Dec').element();
		const phone = { title: px(title()) / covers()[0].height, date: px(date) };

		await page.viewport(1280, 800);
		const desktop = { title: px(title()) / covers()[0].height, date: px(date) / covers()[0].height };

		// The Style lab's title is 57px on its 400px-tall cover and its date tag 20px, which stops at 15px on a phone.
		expect(phone.title).toBeCloseTo(0.1425, 3);
		expect(desktop.title).toBeCloseTo(0.1425, 3);
		expect(phone.date).toBe(15);
		expect(desktop.date).toBeCloseTo(0.050625, 3);
	});

	it('clips a long name at two lines and keeps the cover its shape, with the whole name still the heading', async () => {
		const name = 'A night that goes on and on until the morning comes and the lights come up at last';
		await page.viewport(390, 844);
		await render(EventPage, { event: { ...event, name }, party, status: 'listed', version: 'bafyreiopened' });

		await expect.element(page.getByRole('heading', { level: 1, name })).toBeVisible();
		const style = getComputedStyle(title());
		const twoLines = 2 * Number.parseFloat(style.lineHeight) + Number.parseFloat(style.paddingBottom);
		expect(title().scrollHeight).toBeGreaterThan(twoLines);
		expect(title().getBoundingClientRect().height).toBeCloseTo(twoLines, 0);
		const [cover] = covers();
		expect(cover.width / cover.height).toBeCloseTo(4 / 3, 2);
	});
});
