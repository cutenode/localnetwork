import { createRawSnippet, mount, unmount } from 'svelte';
import { cdp, page, userEvent } from 'vitest/browser';
import { afterEach, beforeEach, describe, expect, it, onTestFinished } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { LayoutDashboard } from '@lucide/svelte';
import EditBarFrame from '#lib/components/edit/EditBarFrame.svelte';
import { siteNav } from '#lib/nav.ts';
import { loadFonts } from '#lib/testing/fonts.ts';
import { sticksOut } from '#lib/testing/sideways.ts';
import { largeText } from '#lib/testing/text-size.ts';
import ModeSwitch from '@localnetwork/ui/ModeSwitch.svelte';
import SectionHeader from '@localnetwork/ui/SectionHeader.svelte';
import SidebarLayout from '@localnetwork/ui/SidebarLayout.svelte';
import SiteHeader from '@localnetwork/ui/SiteHeader.svelte';
// The cursor, the page column and the header's scroll padding come from the site's stylesheet, so the tests draw
// with it.
import '../../routes/layout.css';

beforeEach(loadFonts);

const emulate = (features: { name: string; value: string }[], media = '') =>
	cdp().send('Emulation.setEmulatedMedia', { media, features });

afterEach(async () => {
	await emulate([{ name: 'prefers-reduced-motion', value: 'no-preference' }]);
	await page.viewport(414, 896);
});

describe('the title cursor', () => {
	const cursor = async () => {
		const { container } = await render(SectionHeader, { level: 1, title: 'Find DJs' });
		const heading = container.querySelector('h1');

		if (!heading) throw new Error('SectionHeader drew no h1');

		return getComputedStyle(heading, '::after');
	};

	it('stops blinking within 5 seconds', async () => {
		const style = await cursor();
		const seconds = Number.parseFloat(style.animationDuration) * Number(style.animationIterationCount);

		expect(style.animationName).toBe('title-cursor');
		expect(seconds).toBeLessThanOrEqual(5);
	});

	it('holds still under reduced motion', async () => {
		await emulate([{ name: 'prefers-reduced-motion', value: 'reduce' }]);

		expect((await cursor()).animationName).toBe('none');
	});

	it('stays off paper', async () => {
		await emulate([], 'print');

		expect((await cursor()).display).toBe('none');
	});
});

describe('a page beside a sidebar', () => {
	it('gets the whole page column on a desktop', async () => {
		await page.viewport(1440, 900);
		await render(SidebarLayout, {
			label: 'Dashboard',
			groups: [{ items: [{ href: '/dashboard', label: 'Overview', icon: LayoutDashboard }] }],
			current: '/dashboard',
			children: createRawSnippet(() => ({ render: () => '<p data-testid="page">Page</p>' }))
		});

		const column =
			Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--container-page')) * 16;

		expect(page.getByTestId('page').element().getBoundingClientRect().width).toBe(column);
	});

	it('sticks its sidebar at the shared offset under the site header as the page scrolls', async () => {
		await page.viewport(1440, 900);
		const { container } = await render(SiteHeader, { links: [], actions: [] });

		await render(SidebarLayout, {
			label: 'Dashboard',
			groups: [{ items: [{ href: '/dashboard', label: 'Overview', icon: LayoutDashboard }] }],
			current: '/dashboard',
			children: createRawSnippet(() => ({ render: () => '<p style="height: 300vh">Page</p>' }))
		});

		window.scrollTo(0, 2000);

		const header = container.querySelector('header')?.getBoundingClientRect();
		const sidebar = page.getByRole('navigation', { name: 'Dashboard' }).element().getBoundingClientRect();

		const offset =
			Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--spacing-below-header')) * 16;

		expect(sidebar.top).toBe(offset);
		expect(sidebar.top).toBeGreaterThan(header?.bottom ?? Infinity);
		window.scrollTo(0, 0);
	});
});

describe('the site header', () => {
	const links = ['Find DJs', 'Shows', 'Charts', 'Tools'].map((label) => ({ href: `/${label}`, label }));

	const account = {
		handle: '@ada.test',
		name: 'ada',
		links: [{ href: '/dashboard/account', label: 'Account' }],
		signOut: '/logout'
	};

	// A page long enough to scroll, with a heading far down it to jump to.
	const longPage = async () => {
		const { container } = await render(SiteHeader, {
			links,
			actions: [{ href: '/dashboard', label: 'Dashboard' }],
			account
		});

		const heading = document.createElement('h2');

		heading.textContent = 'Far down';
		heading.style.margin = '300vh 0';
		container.append(heading);

		const header = container.querySelector('header');

		if (!header) throw new Error('SiteHeader drew no header');

		return { header, heading };
	};

	afterEach(() => window.scrollTo(0, 0));

	it('stays at the top of the window as the page scrolls', async () => {
		const { header } = await longPage();

		window.scrollTo(0, 2000);

		expect(header.getBoundingClientRect().top).toBe(0);
	});

	it('leaves a jump to an anchor clear of itself', async () => {
		const { header, heading } = await longPage();

		heading.scrollIntoView();

		expect(heading.getBoundingClientRect().top).toBeGreaterThanOrEqual(header.getBoundingClientRect().bottom);
	});

	it('keeps the phone menu inside a short window, scrolling the rest', async () => {
		await page.viewport(390, 360);
		await longPage();
		window.scrollTo(0, 2000);
		await page.getByRole('button', { name: 'Menu' }).click();
		const menu = page.getByRole('navigation', { name: 'Menu' }).element();

		expect(menu.getBoundingClientRect().bottom).toBeLessThanOrEqual(window.innerHeight);
		expect(menu.scrollHeight).toBeGreaterThan(menu.clientHeight);
	});

	it('hides the edit bar while the phone menu is open, and brings it back after', async () => {
		await page.viewport(390, 360);
		await longPage();
		await render(EditBarFrame, {});
		const editBar = page.getByRole('button', { name: 'More for this page' });

		await expect.element(editBar).toBeVisible();
		await page.getByRole('button', { name: 'Menu' }).click();
		// Hidden, so it drops out of the accessibility tree and a role query finds nothing.
		await expect.poll(() => editBar.query()).toBeNull();
		await userEvent.keyboard('{Escape}');
		await expect.element(editBar).toBeVisible();
	});
});

describe('the site header with text at 200%', () => {
	const staff = siteNav(
		{
			did: 'did:plc:ada',
			handle: 'ada.test',
			roles: ['moderator'],
			isAdmin: false,
			isStaff: true,
			spacesCapable: true
		},
		3
	);

	// The color mode switch, the widest thing the bar can hold besides the links.
	const modes = createRawSnippet(() => ({
		render: () => '<div></div>',
		setup: (target) => {
			const modeSwitch = mount(ModeSwitch, {
				target,
				props: {
					scheme: 'dark',
					label: 'Colors',
					labels: { auto: 'Match system', dark: 'Dark', light: 'Light', green: 'Green' },
					onpick: () => undefined
				}
			});

			return () => void unmount(modeSwitch);
		}
	}));

	// Text enlarged by the page's own root size (as a user style sheet does) and by the browser's text size setting,
	// which media queries follow too.
	const enlarge = {
		root: async () => onTestFinished(largeText()),
		browser: async () => {
			await cdp().send('Page.setFontSizes', { fontSizes: { standard: 32 } });
		}
	};

	afterEach(async () => {
		await cdp().send('Page.setFontSizes', { fontSizes: { standard: 16 } });
	});

	/** The pairs of the bar's controls that overlap, as their names. */
	const overlapping = (bar: Element) => {
		const boxes = [...bar.querySelectorAll('a, button')].filter((control) =>
			control.checkVisibility({ visibilityProperty: true })
		);

		return boxes.flatMap((control, i) =>
			boxes.slice(i + 1).flatMap((other) => {
				const [a, b] = [control.getBoundingClientRect(), other.getBoundingClientRect()];
				const isOverlapping = a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
				const isNested = control.contains(other) || other.contains(control);

				return isOverlapping && !isNested ? [`${control.textContent?.trim()} and ${other.textContent?.trim()}`] : [];
			})
		);
	};

	describe.each(Object.entries(enlarge))('enlarged by the %s', (_how, grow) => {
		it.each([390, 768, 1280])('fits at %ipx with nothing overlapping, with its menu closed and open', async (width) => {
			await grow();
			await page.viewport(width, 900);
			const { container } = await render(SiteHeader, { ...staff, current: '/djs', modes, modesLabel: 'Colors' });
			const bar = container.querySelector('header > div');

			if (!bar) throw new Error('SiteHeader drew no bar');

			expect(sticksOut()).toBeUndefined();
			expect(overlapping(bar)).toEqual([]);
			await page.getByRole('button', { name: /^Menu/ }).click();
			const menu = page.getByRole('navigation', { name: 'Menu' }).element();

			expect(sticksOut()).toBeUndefined();
			// The menu scrolls, so it would hide a row too wide for it rather than widen the page.
			expect(menu.scrollWidth).toBeLessThanOrEqual(menu.clientWidth);
		});
	});
});
