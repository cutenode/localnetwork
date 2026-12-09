import { cdp, page, userEvent } from 'vitest/browser';
import { afterEach, describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { applyColorScheme, COLOR_SCHEME_COOKIE, COLOR_SCHEMES, sweepIn } from '#lib/color-scheme.ts';
import { contrast } from './contrast.ts';
import ModeSwitch from './ModeSwitch.svelte';
// The rings and the page's ground come from the site's stylesheet, so the tests draw with it.
import '../../routes/layout.css';

const labels = { auto: 'Match system', dark: 'Dark', light: 'Light', green: 'Green' };

const root = document.documentElement;

afterEach(async () => {
	for (const animation of document.getAnimations()) animation.finish();
	await cdp().send('Emulation.setEmulatedMedia', { features: [] });
	root.classList.remove(...COLOR_SCHEMES);
	document.cookie = `${COLOR_SCHEME_COOKIE}=; path=/; max-age=0`;
});

describe('ModeSwitch', () => {
	it.each(['dark', 'light'] as const)('should ring the %s swatch at 3:1 when the system matches it', async (system) => {
		// Arrange
		await systemIs(system);
		root.classList.add('auto');
		await render(ModeSwitch, { scheme: 'auto', label: 'Colours', labels, onpick: () => {} });

		// Act
		const ring = ringOf(labels[system]);

		// Assert
		expect(contrast(ring, pageGround())).toBeGreaterThanOrEqual(3);
	});

	it("should keep the thin ring on a swatch the page doesn't match", async () => {
		// Arrange
		await systemIs('dark');
		root.classList.add('auto');
		await render(ModeSwitch, { scheme: 'auto', label: 'Colours', labels, onpick: () => {} });

		// Act
		const [dark, light] = [ringOf('Dark'), ringOf('Light')];

		// Assert
		expect(light).not.toBe(dark);
		expect(contrast(light, pageGround())).toBeLessThan(3);
	});

	it('should switch the page without the sweep on an arrow key pick', async () => {
		// Arrange
		root.classList.add('dark');
		await render(ModeSwitch, { scheme: 'dark', label: 'Colours', labels, onpick: switchPage });
		page.getByRole('radio', { name: 'Dark' }).element().focus();

		// Act
		await userEvent.keyboard('{ArrowRight}');
		await nextFrames();

		// Assert
		expect([...root.classList]).toEqual(['light']);
		expect(sweeps()).toEqual([]);
	});

	it('should sweep a clicked pick in from its swatch', async () => {
		// Arrange
		root.classList.add('dark');
		await render(ModeSwitch, { scheme: 'dark', label: 'Colours', labels, onpick: switchPage });

		// Act
		await userEvent.click(page.getByRole('radio', { name: 'Light' }));

		// Assert
		await expect.poll(sweeps).toHaveLength(1);
		expect([...root.classList]).toEqual(['light']);
	});
});

// Helpers

/** The root layout's onpick: the mode, swept in when there's a point to sweep from. */
function switchPage(scheme: (typeof COLOR_SCHEMES)[number], from?: { x: number; y: number }) {
	return sweepIn(() => applyColorScheme(scheme), from);
}

/** The system's light or dark setting, as `prefers-color-scheme` answers it. */
function systemIs(value: 'light' | 'dark') {
	return cdp().send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value }] });
}

/** The page's ground in the mode it's drawn in, as theme.css writes it. */
function pageGround() {
	return getComputedStyle(root).getPropertyValue('--color-bg').trim();
}

/** The colour of the ring around the named swatch, as #rrggbb. */
function ringOf(name: string) {
	const swatch = page.getByRole('radio', { name }).element().firstElementChild;

	if (!swatch) throw new Error(`the ${name} swatch drew nothing`);

	const shadows = [
		...getComputedStyle(swatch).boxShadow.matchAll(
			/rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\) 0px 0px 0px ([\d.]+)px/g
		)
	];

	const ring = shadows.find(([, , , , alpha, spread]) => Number(spread) > 0 && alpha !== '0');

	if (!ring) throw new Error(`the ${name} swatch has no ring`);

	return `#${ring
		.slice(1, 4)
		.map((channel) => Number(channel).toString(16).padStart(2, '0'))
		.join('')}`;
}

/** The mode switch's sweeps running on the page. */
function sweeps() {
	return document
		.getAnimations()
		.filter(({ effect }) => effect instanceof KeyframeEffect && effect.pseudoElement === '::view-transition-new(root)');
}

/** Waits two frames, long enough for a view transition to start its animations. */
function nextFrames() {
	return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
}
