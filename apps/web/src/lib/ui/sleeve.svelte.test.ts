import { createRawSnippet } from 'svelte';
import { cdp, page, userEvent } from 'vitest/browser';
import { beforeEach, describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { SITE_NAME } from '#lib/meta.ts';
import Sleeve from './Sleeve.svelte';
// How the cover sits, and where the mark shows, is down to the site's classes, so the test draws with them.
import '../../routes/layout.css';

const reducedMotion = (value: 'reduce' | 'no-preference') =>
	cdp().send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value }] });

// Wide, where the mark sits on the cover.
beforeEach(async () => {
	await page.viewport(1280, 800);
	await reducedMotion('no-preference');
});

// The headline says whether it's been told someone is in the form, so a test can read it.
const headline = createRawSnippet((typing: () => boolean) => ({
	render: () => '<span></span>',
	setup: (node: Element) => {
		$effect(() => {
			node.textContent = typing() ? 'Holding still' : 'Swapping';
		});
	}
}));

const form = createRawSnippet(() => ({
	render: () => '<form><label>Handle <input name="handle" /></label><button>Sign in</button></form>'
}));

const show = async () => {
	await render(Sleeve, { headline, children: form });
	// Sent, the browser would leave for the next page; the test stays to watch the sleeve.
	document.querySelector('form')?.addEventListener('submit', (event) => event.preventDefault());
};

const bars = () => [...document.querySelectorAll('[aria-hidden="true"] svg rect')];

// Kicks are drawn from script, the playing once sent from the stylesheet.
const kicking = () =>
	bars().some((bar) => bar.getAnimations().some((animation) => !(animation instanceof CSSAnimation)));

const playing = () =>
	bars().some((bar) =>
		bar
			.getAnimations()
			.some((animation) => animation instanceof CSSAnimation && animation.effect?.getTiming().iterations === Infinity)
	);

describe('Sleeve', () => {
	it('keeps the cover from screen readers, with the site name on it', async () => {
		await show();

		await expect.element(page.getByRole('textbox', { name: 'Handle' })).toBeInTheDocument();
		expect(page.getByText(SITE_NAME).element().closest('[aria-hidden="true"]')).not.toBeNull();
	});

	it("tells the headline when someone's in the form", async () => {
		await show();
		await expect.element(page.getByText('Swapping')).toBeInTheDocument();

		await page.getByRole('textbox', { name: 'Handle' }).click();
		await expect.element(page.getByText('Holding still')).toBeInTheDocument();

		// Moving within the form isn't leaving it.
		await userEvent.tab();
		await expect.element(page.getByRole('button', { name: 'Sign in' })).toHaveFocus();
		await expect.element(page.getByText('Holding still')).toBeInTheDocument();

		page.getByRole('button', { name: 'Sign in' }).element().blur();
		await expect.element(page.getByText('Swapping')).toBeInTheDocument();
	});

	it("kicks the mark's bars at each keystroke", async () => {
		await show();
		expect(kicking()).toBe(false);

		await userEvent.type(page.getByRole('textbox', { name: 'Handle' }), 'n');
		expect(kicking()).toBe(true);
	});

	it('holds still at each keystroke under reduced motion', async () => {
		await reducedMotion('reduce');
		await show();

		await userEvent.type(page.getByRole('textbox', { name: 'Handle' }), 'n');
		expect(kicking()).toBe(false);
	});

	it('plays once sent, and stops when the browser brings the page back', async () => {
		await show();
		expect(playing()).toBe(false);

		await page.getByRole('button', { name: 'Sign in' }).click();
		await expect.poll(playing).toBe(true);

		window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
		await expect.poll(playing).toBe(false);
	});
});
