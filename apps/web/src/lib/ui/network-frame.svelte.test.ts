import { createRawSnippet } from 'svelte';
import { page, userEvent } from 'vitest/browser';
import { afterEach, describe, expect, it, onTestFinished } from 'vitest';
import { render } from 'vitest-browser-svelte';
import Mark from '@localnetwork/ui/Mark.svelte';
import SiteFooter from '@localnetwork/ui/SiteFooter.svelte';
import SiteHeader from '@localnetwork/ui/SiteHeader.svelte';
import { markColors, siteStyle } from '@localnetwork/ui/site.ts';
import { sites } from '@localnetwork/ui/sites.ts';
import locallibrary from '@localnetwork/ui/sites/locallibrary.ts';
// The accents come from the design system's stylesheet, so the tests draw with it.
import '../../routes/layout.css';

const actions = [{ href: '/login', label: 'Sign in' }];

const wide = () => page.viewport(1280, 800);

/** A site's row in the switcher, read out with its name and what it's for. */
const entry = (name: string) => new RegExp(`^${name.replaceAll('.', String.raw`\.`)} `);

afterEach(() => page.viewport(414, 896));

describe('the site switcher', () => {
	it('lists every site with the current one marked, and Escape closes it and returns focus', async () => {
		await wide();
		await render(SiteHeader, { name: 'locallibrary', bars: locallibrary.bars, sites, links: [], actions });
		const button = page.getByRole('button', { name: 'Sites in localnetwork' });

		await expect.element(page.getByRole('link', { name: 'locallibrary' }).first()).toHaveAttribute('href', '/');
		await expect.element(button).toHaveAttribute('aria-expanded', 'false');
		await button.click();
		const menu = page.getByRole('navigation', { name: 'Sites in localnetwork' });

		for (const site of sites)
			await expect
				.element(menu.getByRole('link', { name: `${site.name} ${site.blurb}` }))
				.toHaveAttribute('href', site.url);
		await expect
			.element(menu.getByRole('link', { name: entry('locallibrary') }))
			.toHaveAttribute('aria-current', 'true');
		expect(menu.element().querySelectorAll('[aria-current]')).toHaveLength(1);

		await userEvent.keyboard('{Escape}');
		await expect.element(menu).not.toBeInTheDocument();
		await expect.element(button).toHaveFocus();
	});

	it('closes on a click outside it, on tabbing past it, and on picking a site', async () => {
		await wide();
		await render(SiteHeader, { sites, links: [], actions });
		const button = page.getByRole('button', { name: 'Sites in localnetwork' });
		const menu = page.getByRole('navigation', { name: 'Sites in localnetwork' });

		await button.click();
		document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
		await expect.element(button).toHaveAttribute('aria-expanded', 'false');

		await button.click();

		for (const _ of sites) await userEvent.tab();
		await expect.element(menu.getByRole('link', { name: entry('prty.dev') })).toHaveFocus();
		// Focus leaving the page, to nowhere in it, keeps it open.
		menu
			.getByRole('link', { name: entry('prty.dev') })
			.element()
			.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
		await expect.element(menu).toBeInTheDocument();
		await userEvent.tab();
		await expect.element(menu).not.toBeInTheDocument();

		await button.click();
		// A press inside the menu keeps it open until the link is followed.
		menu
			.getByRole('link', { name: entry('localparty') })
			.element()
			.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
		await expect.element(menu).toBeInTheDocument();
		menu
			.getByRole('link', { name: entry('localparty') })
			.element()
			.addEventListener('click', (event) => event.preventDefault());
		await menu.getByRole('link', { name: entry('localparty') }).click();
		await expect.element(menu).not.toBeInTheDocument();
	});

	it('ends the phone menu with every site', async () => {
		await page.viewport(390, 800);
		await render(SiteHeader, { name: 'localparty', sites, links: [], actions, open: true });
		const menu = page.getByRole('navigation', { name: 'Menu' });

		// Hidden, so no one finds it: a phone reaches the sites from the menu.
		await expect.element(page.getByRole('button', { name: 'Sites in localnetwork' })).not.toBeInTheDocument();

		for (const site of sites)
			await expect
				.element(menu.getByRole('link', { name: `${site.name} ${site.blurb}` }))
				.toHaveAttribute('href', site.url);
		await expect.element(menu.getByRole('link', { name: entry('localparty') })).toHaveAttribute('aria-current', 'true');
	});

	it("isn't there without the sites, and the logo stays Local Network's", async () => {
		await wide();
		await render(SiteHeader, { links: [], actions });

		await expect.element(page.getByRole('link', { name: 'Local Network' })).toHaveAttribute('href', '/');
		await expect.element(page.getByRole('button', { name: 'Sites in localnetwork' })).not.toBeInTheDocument();
	});
});

describe('SiteFooter', () => {
	const children = createRawSnippet(() => ({ render: () => '<a href="/about">About</a>' }));

	it("leads a phone's footer with the site's name, home, then its own links", async () => {
		await page.viewport(390, 800);
		await render(SiteFooter, { name: 'localtoolkit', children });

		await expect.element(page.getByRole('link', { name: 'localtoolkit' })).toHaveAttribute('href', '/');
		await expect.element(page.getByRole('link', { name: 'About' })).toHaveAttribute('href', '/about');
		await expect.element(page.getByRole('navigation', { name: 'Every localnetwork site' })).not.toBeInTheDocument();
	});

	it('names every site in localnetwork, given them, with the current one marked', async () => {
		await wide();
		await render(SiteFooter, { name: 'prty.dev', sites, children });
		const row = page.getByRole('navigation', { name: 'Every localnetwork site' });

		for (const site of sites)
			await expect.element(row.getByRole('link', { name: site.name })).toHaveAttribute('href', site.url);
		await expect.element(row.getByRole('link', { name: 'prty.dev' })).toHaveAttribute('aria-current', 'true');
	});
});

describe("a site's accent", () => {
	// An element with the site's style, in a mode set on the element itself, as theme.css matches it.
	const accentIn = (mode?: 'light' | 'green') => {
		const element = document.createElement('div');

		element.dataset.site = 'locallibrary';
		element.setAttribute('style', siteStyle(locallibrary));

		if (mode) element.classList.add(mode);
		document.body.append(element);
		onTestFinished(() => element.remove());

		return getComputedStyle(element).getPropertyValue('--color-accent').trim();
	};

	it("takes the current mode's, in Dark, Light and Green", async () => {
		expect(accentIn()).toBe(locallibrary.accent.dark.accent);
		expect(accentIn('light')).toBe(locallibrary.accent.light.accent);
		expect(accentIn('green')).toBe(locallibrary.accent.green.accent);
	});
});

describe('Mark', () => {
	it("draws a site's own bar heights, centered", async () => {
		const { container } = await render(Mark, { bars: locallibrary.bars });
		const rects = [...container.querySelectorAll('rect')];

		expect(rects.map((rect) => Number(rect.getAttribute('height')))).toEqual([...locallibrary.bars]);
		expect(rects.map((rect) => Number(rect.getAttribute('y')))).toEqual(
			locallibrary.bars.map((height) => (20 - height) / 2)
		);
	});

	it("draws a site's colors in the current mode only", async () => {
		const colors = markColors(locallibrary, sites);
		const { container } = await render(Mark, { bars: locallibrary.bars, colors });
		const svg = container.querySelector('svg');

		if (svg === null) throw new Error('Mark drew no svg');

		// The mark takes the mode of the nearest element that sets one, as theme.css matches it.
		const shownIn = (mode?: 'light' | 'green') => {
			const element = document.createElement('div');

			element.dataset.site = 'locallibrary';

			if (mode) element.classList.add(mode);

			element.append(svg);
			document.body.append(element);
			onTestFinished(() => element.remove());

			return [...svg.querySelectorAll('g')].flatMap((g) =>
				getComputedStyle(g).display === 'none' ? [] : [g.dataset.mode]
			);
		};

		expect(shownIn()).toEqual(['dark']);
		expect(shownIn('light')).toEqual(['light']);
		expect(shownIn('green')).toEqual(['green']);
		expect([...svg.querySelectorAll('g[data-mode="green"] rect')].map((rect) => rect.getAttribute('fill'))).toEqual(
			colors.green
		);
	});
});
