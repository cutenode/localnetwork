import { cdp, page, userEvent } from 'vitest/browser';
import { afterEach, describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import type { ColorScheme } from '#lib/color-scheme.ts';
import ModeSwitch from './ModeSwitch.svelte';
// Where the blob sits and how the icons move is down to the site's classes, so the test draws with them.
import '../../routes/layout.css';

const labels = { auto: 'Match system', dark: 'Dark', light: 'Light', green: 'Green' };

const reducedMotion = (value: 'reduce' | 'no-preference') =>
	cdp().send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value }] });

const show = (scheme: ColorScheme) => render(ModeSwitch, { scheme, label: 'Colours', labels, onpick: () => {} });

const centreX = (el: Element) => {
	const box = el.getBoundingClientRect();

	return box.left + box.width / 2;
};

// The accent blob is drawn behind the buttons and hidden from screen readers, so it's found by where it sits.
const blob = () =>
	page.getByRole('radiogroup', { name: 'Colours' }).element().querySelector(':scope > span[aria-hidden]');

const icon = (name: string) => page.getByRole('radio', { name }).element().querySelector('svg');

afterEach(() => reducedMotion('no-preference'));

describe('ModeSwitch', () => {
	it('sits the blob under the current mode, and moves it when the mode changes', async () => {
		const { rerender } = await show('light');
		expect(centreX(blob()!)).toBeCloseTo(centreX(page.getByRole('radio', { name: 'Light' }).element()), 0);

		await rerender({ scheme: 'green' });
		document.getAnimations().forEach((animation) => animation.finish());
		await expect
			.poll(() => centreX(blob()!))
			.toBeCloseTo(centreX(page.getByRole('radio', { name: 'Green' }).element()), 0);
	});

	it('tilts an icon under the pointer', async () => {
		await show('dark');
		await userEvent.hover(page.getByRole('radio', { name: 'Light' }));
		await expect.poll(() => getComputedStyle(icon('Light')!).rotate).not.toBe('none');
	});

	it('holds the icons still under reduced motion', async () => {
		await reducedMotion('reduce');
		await show('dark');
		await userEvent.hover(page.getByRole('radio', { name: 'Light' }));
		const style = getComputedStyle(icon('Light')!);
		expect([style.rotate, style.translate]).toEqual(['none', 'none']);
	});
});
