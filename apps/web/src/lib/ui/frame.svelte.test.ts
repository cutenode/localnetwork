import { createRawSnippet } from 'svelte';
import { cdp, page } from 'vitest/browser';
import { afterEach, describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { LayoutDashboard } from '@lucide/svelte';
import SectionHeader from './SectionHeader.svelte';
import SidebarLayout from './SidebarLayout.svelte';
// The cursor and the page column come from the site's stylesheet, so the tests draw with it.
import '../../routes/layout.css';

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
});
