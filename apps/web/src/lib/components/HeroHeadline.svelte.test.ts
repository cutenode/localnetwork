import { cdp, page } from 'vitest/browser';
import { flushSync } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import headline from '#lib/headline.json' with { type: 'json' };
import { loadFonts } from '#lib/testing/fonts.ts';
import HeroHeadline from './HeroHeadline.svelte';
// What's showing is down to the site's classes, so the test draws with them.
import '../../routes/layout.css';

beforeEach(loadFonts);

const { verbs } = headline;

const nouns = headline.nouns.map((noun) => `${noun}.`);

const isShowing = (el: Element) => el.checkVisibility({ visibilityProperty: true, opacityProperty: true });

// The drawn copies of these words that can be seen right now, old and new together mid-swap.
const showing = (words: string[]) =>
	words.flatMap((word) => page.getByText(word, { exact: true }).elements().filter(isShowing));

const words = (els: Element[]) => els.map((el) => el.textContent).join('|');

const show = (interval: number) => render(HeroHeadline, { interval });

// Draws the swaps that fake timers just made, and plays their animations to the end, since an outgoing
// word stays in sight until its own animation is done.
const settle = () => {
	flushSync();
	document.getAnimations().forEach((animation) => animation.finish());
};

const reducedMotion = (value: 'reduce' | 'no-preference') =>
	cdp().send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value }] });

// The swaps run on the test's clock, so a slow machine can't make the headline look stuck or miss a swap.
beforeEach(() => {
	vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});

afterEach(() => {
	vi.useRealTimers();

	return reducedMotion('no-preference');
});

describe('HeroHeadline', () => {
	it('reads as the first pair', async () => {
		await show(2200);

		await expect.element(page.getByText(`${verbs[0]} your ${nouns[0]}`, { exact: true })).toBeInTheDocument();
		expect(words(showing(verbs))).toBe(verbs[0]);
		expect(words(showing(nouns))).toBe(nouns[0]);
	});

	it('swaps the verb and the noun on their own timers while "your" stays put', async () => {
		const interval = 300;
		await show(interval);
		const your = page.getByText('your', { exact: true }).element();
		const { left, top } = your.getBoundingClientRect();
		let last = [verbs[0], nouns[0]];
		let alone = false;
		const seen = [new Set<string>(), new Set<string>()];

		const sample = () => {
			const now = [words(showing(verbs)), words(showing(nouns))];
			const changed = now.map((slot, s) => slot !== last[s]);
			// One slot swapping while the other holds still, which a shared timer would never show.
			alone ||= changed[0] !== changed[1];
			last = now;

			now.forEach((slot, s) => slot.split('|').forEach((word) => seen[s].add(word)));

			return alone && seen.every((slot) => slot.size > 1);
		};

		// A frame at a time, for ten intervals.
		let done = false;

		for (let t = 0; t < interval * 10 && !done; t += 16) {
			vi.advanceTimersByTime(16);
			settle();
			done = sample();
		}

		expect(done).toBe(true);
		expect(your.getBoundingClientRect()).toMatchObject({ left, top });
	});

	it('keeps swapping each word after its first swap', async () => {
		const interval = 100;
		await show(interval);
		let last = [verbs[0], nouns[0]];
		const swaps = [0, 0];

		// Each wait is at most 1.4 intervals, so three intervals hold at least two swaps per slot.
		for (let t = 0; t < interval * 3; t += 10) {
			vi.advanceTimersByTime(10);
			settle();
			const now = [words(showing(verbs)), words(showing(nouns))];
			now.forEach((slot, s) => {
				if (slot !== last[s]) swaps[s]++;
			});
			last = now;
		}

		expect(swaps.every((count) => count >= 2)).toBe(true);
	});

	it('brings new words in from above and from below', async () => {
		const { container } = await show(250);
		const slots = [...container.querySelectorAll('[aria-hidden="true"] > .inline-grid')];
		const from = new Set<'above' | 'below'>();

		// Each swap's direction is a coin toss, so forty swaps all one way would be a broken headline (two in a
		// trillion by chance).
		for (let swap = 0; swap < 40 && from.size < 2; swap++) {
			vi.advanceTimersToNextTimer();
			flushSync();

			// Its animation hasn't started yet, so the word just swapped in still sits where it comes from.
			for (const slot of slots) {
				const home = slot.getBoundingClientRect().top;

				for (const word of slot.querySelectorAll(':scope > :not(.invisible)')) {
					const offset = word.getBoundingClientRect().top - home;

					if (Math.abs(offset) >= 1) from.add(offset < 0 ? 'above' : 'below');
				}
			}

			settle();
		}

		expect(from.size).toBe(2);
	});

	it('holds still while paused, and moves again after', async () => {
		const interval = 100;
		const { rerender } = await render(HeroHeadline, { interval, paused: true });

		vi.advanceTimersByTime(interval * 4);
		settle();
		expect(words(showing(verbs))).toBe(verbs[0]);
		expect(words(showing(nouns))).toBe(nouns[0]);

		await rerender({ interval, paused: false });
		// One swap and no more, since a second one could bring the first word back.
		vi.advanceTimersToNextTimer();
		settle();
		expect(words(showing(verbs)) !== verbs[0] || words(showing(nouns)) !== nouns[0]).toBe(true);
	});

	it('sets the three on their own lines, flush left, when stacked', async () => {
		await page.viewport(1280, 800);
		await render(HeroHeadline, { stack: true });
		const [verb, noun] = [...showing(verbs), ...showing(nouns)].map((el) => el.getBoundingClientRect());
		const your = page.getByText('your', { exact: true }).element().getBoundingClientRect();

		expect(verb.top).toBeLessThan(your.top);
		expect(your.top).toBeLessThan(noun.top);
		expect(your.left).toBeCloseTo(verb.left, 0);
		expect(noun.left).toBeCloseTo(verb.left, 0);
	});

	it('stays on the first pair with reduced motion', async () => {
		await reducedMotion('reduce');
		const interval = 100;
		await show(interval);

		// Moving, both slots would have swapped by now.
		vi.advanceTimersByTime(interval * 4);
		settle();
		expect(words(showing(verbs))).toBe(verbs[0]);
		expect(words(showing(nouns))).toBe(nouns[0]);
	});
});
