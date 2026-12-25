import { cdp, page, userEvent } from 'vitest/browser';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import {
	applyColorScheme,
	COLOR_SCHEME_COOKIE,
	COLOR_SCHEMES,
	sweepIn,
	type ColorScheme
} from '@localnetwork/ui/color-scheme.ts';
import { loadFonts } from '#lib/testing/fonts.ts';
import ModeSwitch from '@localnetwork/ui/ModeSwitch.svelte';
// Where the blob sits and how the icons move is down to the site's classes, so the test draws with them.
import '../../routes/layout.css';

beforeEach(loadFonts);

const labels = { auto: 'Match system', dark: 'Dark', light: 'Light', green: 'Green' };

// Each call sets every emulated media feature, so one left out goes back to the browser's own.
const emulate = (features: { name: 'prefers-reduced-motion' | 'forced-colors'; value: string }[]) =>
	cdp().send('Emulation.setEmulatedMedia', { features });

const reducedMotion = () => emulate([{ name: 'prefers-reduced-motion', value: 'reduce' }]);

const show = (scheme: ColorScheme) => render(ModeSwitch, { scheme, label: 'Colors', labels, onpick: () => {} });

const centerX = (el: Element) => {
	const box = el.getBoundingClientRect();

	return box.left + box.width / 2;
};

// The accent blob is drawn behind the buttons and hidden from screen readers, so it's found by where it sits.
const blob = () =>
	page.getByRole('radiogroup', { name: 'Colors' }).element().querySelector(':scope > span[aria-hidden]');

const icon = (name: string) => page.getByRole('radio', { name }).element().querySelector('svg');

const root = document.documentElement;

/** The root layout's onpick: the mode, swept in when there's a point to sweep from. */
const switchPage = (scheme: ColorScheme, from?: { x: number; y: number }) =>
	sweepIn(() => applyColorScheme(scheme), from);

/** The mode switch's sweeps among `animations`, the page's running ones by default. */
const sweeps = (animations = document.getAnimations()) =>
	animations.filter(
		({ effect }) => effect instanceof KeyframeEffect && effect.pseudoElement === '::view-transition-new(root)'
	);

/**
 * Renders the switch with the root layout's onpick, and gives `started`, the animations running the moment a pick's
 * sweep has started. The sweep is held right there: it lasts 550ms, a click can take longer than that to come back, and
 * pausing a sweep that has already ended starts it again.
 */
const renderSwept = async () => {
	const started = Promise.withResolvers<Animation[]>();

	await render(ModeSwitch, {
		scheme: 'dark',
		label: 'Colors',
		labels,
		onpick: (scheme, from) =>
			void switchPage(scheme, from)
				.then(() => {
					const running = document.getAnimations();

					for (const sweep of sweeps(running)) sweep.pause();

					return running;
				})
				.then(started.resolve)
	});

	return { started: started.promise };
};

/** Waits two frames, long enough for a view transition to start its animations. */
const nextFrames = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

afterEach(async () => {
	for (const animation of document.getAnimations()) animation.finish();
	await emulate([]);
	root.classList.remove(...COLOR_SCHEMES);
	document.cookie = `${COLOR_SCHEME_COOKIE}=; path=/; max-age=0`;
});

describe('ModeSwitch', () => {
	it('sits the blob under the current mode, and moves it when the mode changes', async () => {
		const { rerender } = await show('light');
		expect(centerX(blob()!)).toBeCloseTo(centerX(page.getByRole('radio', { name: 'Light' }).element()), 0);

		await rerender({ scheme: 'green' });
		document.getAnimations().forEach((animation) => animation.finish());
		await expect
			.poll(() => centerX(blob()!))
			.toBeCloseTo(centerX(page.getByRole('radio', { name: 'Green' }).element()), 0);
	});

	it('tilts an icon under the pointer', async () => {
		await show('dark');
		await userEvent.hover(page.getByRole('radio', { name: 'Light' }));
		await expect.poll(() => getComputedStyle(icon('Light')!).rotate).not.toBe('none');
	});

	it('holds the icons still under reduced motion', async () => {
		await reducedMotion();
		await show('dark');
		await userEvent.hover(page.getByRole('radio', { name: 'Light' }));
		const style = getComputedStyle(icon('Light')!);
		expect([style.rotate, style.translate]).toEqual(['none', 'none']);
	});

	it('springs the blob across in 300ms', async () => {
		const { rerender } = await show('light');
		// Where it starts, read before the change so the browser has a position to move it from.
		expect(centerX(blob()!)).toBeCloseTo(centerX(page.getByRole('radio', { name: 'Light' }).element()), 0);

		await rerender({ scheme: 'green' });
		const [move] = blob()!.getAnimations();

		expect(move?.effect?.getTiming().duration).toBe(300);
	});

	it('moves the blob at once under reduced motion', async () => {
		await reducedMotion();
		const { rerender } = await show('light');
		expect(centerX(blob()!)).toBeCloseTo(centerX(page.getByRole('radio', { name: 'Light' }).element()), 0);

		await rerender({ scheme: 'green' });
		expect(blob()!.getAnimations()).toEqual([]);
		expect(centerX(blob()!)).toBeCloseTo(centerX(page.getByRole('radio', { name: 'Green' }).element()), 0);
	});

	it('outlines the picked mode in forced colors, where the blob is painted over', async () => {
		await emulate([{ name: 'forced-colors', value: 'active' }]);
		await show('light');

		const outline = (name: string) => {
			const style = getComputedStyle(page.getByRole('radio', { name }).element());

			return [style.outlineStyle, style.outlineWidth];
		};

		expect(outline('Light')).toEqual(['solid', '2px']);
		expect(outline('Dark')[0]).toBe('none');
	});

	it('leaves the picked mode unoutlined outside forced colors', async () => {
		await show('light');
		expect(getComputedStyle(page.getByRole('radio', { name: 'Light' }).element()).outlineStyle).toBe('none');
	});

	it('switches the page without the sweep on an arrow key pick', async () => {
		root.classList.add('dark');
		await render(ModeSwitch, { scheme: 'dark', label: 'Colors', labels, onpick: switchPage });
		page.getByRole('radio', { name: 'Dark' }).element().focus();

		await userEvent.keyboard('{ArrowRight}');
		await nextFrames();

		expect([...root.classList]).toEqual(['light']);
		expect(sweeps()).toEqual([]);
	});

	it('sweeps a clicked pick in from its button', async () => {
		root.classList.add('dark');
		const { started } = await renderSwept();

		await userEvent.click(page.getByRole('radio', { name: 'Light' }));

		expect(sweeps(await started)).toHaveLength(1);
		expect([...root.classList]).toEqual(['light']);
	});

	it('sweeps the page as one, parts a navigation moves on their own included, and is gone after', async () => {
		root.classList.add('dark');
		const { started } = await renderSwept();
		const main = document.body.appendChild(document.createElement('main'));
		main.style.viewTransitionName = 'page';

		try {
			await userEvent.click(page.getByRole('radio', { name: 'Light' }));
			const running = await started;
			expect(sweeps(running)).toHaveLength(1);

			const pageParts = running.filter(
				({ effect }) => effect instanceof KeyframeEffect && effect.pseudoElement?.endsWith('(page)')
			);

			expect(pageParts).toEqual([]);

			for (const sweep of sweeps(running)) sweep.finish();
			await expect.poll(() => root.matches(':active-view-transition-type(theme)')).toBe(false);
		} finally {
			main.remove();
		}
	});

	it('shows an arrow key pick at once while a click is still sweeping in', async () => {
		root.classList.add('dark');
		const { started } = await renderSwept();

		await userEvent.click(page.getByRole('radio', { name: 'Light' }));

		// Held where it started, so the key lands mid-sweep however long the click took to come back.
		await started;
		expect([sweeps().length, root.matches(':active-view-transition')]).toEqual([1, true]);
		await userEvent.keyboard('{ArrowRight}');

		expect([...root.classList]).toEqual(['green']);
		expect(root.matches(':active-view-transition')).toBe(false);
		// Nor is the cut-short sweep left to clip the next transition's page.
		await expect.poll(() => sweeps()).toEqual([]);
	});

	it('switches without the sweep in a browser without view transition types', async () => {
		const types = Object.getOwnPropertyDescriptor(window, 'ViewTransitionTypeSet')!;
		Reflect.deleteProperty(window, 'ViewTransitionTypeSet');
		root.classList.add('dark');

		try {
			await render(ModeSwitch, { scheme: 'dark', label: 'Colors', labels, onpick: switchPage });
			await userEvent.click(page.getByRole('radio', { name: 'Light' }));
			await nextFrames();

			expect([...root.classList]).toEqual(['light']);
			expect(sweeps()).toEqual([]);
		} finally {
			Object.defineProperty(window, 'ViewTransitionTypeSet', types);
		}
	});
});
