import { page } from 'vitest/browser';
import { afterEach, describe, expect, it, onTestFinished } from 'vitest';
import { render } from 'vitest-browser-svelte';
import GuideList from './GuideList.page-only.svelte';
// Whether the list is folded is down to the site's classes.
import '../../routes/layout.css';

const guides = [
	{ slug: 'readme', title: 'Overview' },
	{ slug: 'install', title: 'Installing localtoolbox' },
	{ slug: 'player', title: 'The player' }
];

const list = page.getByRole('navigation', { name: 'Guides' });

afterEach(() => page.viewport(414, 896));

describe('GuideList', () => {
	it("links each guide to its page under the tool's, and marks the open one as the current page", async () => {
		await page.viewport(1280, 800);

		await render(GuideList, { tool: 'localtoolbox', guides, current: 'install' });

		const links = list.getByRole('link').elements();
		expect(links.map((link) => [link.textContent, link.getAttribute('href')])).toEqual([
			['Overview', '/tools/localtoolbox/docs/readme'],
			['Installing localtoolbox', '/tools/localtoolbox/docs/install'],
			['The player', '/tools/localtoolbox/docs/player']
		]);
		expect(links.map((link) => link.getAttribute('aria-current'))).toEqual([null, 'page', null]);
	});

	it('marks no guide on the tool page itself', async () => {
		await page.viewport(1280, 800);

		await render(GuideList, { tool: 'localtoolbox', guides });

		await expect.element(list.getByRole('link', { name: 'Overview' })).toBeVisible();
		expect(
			list
				.getByRole('link')
				.elements()
				.filter((link) => link.hasAttribute('aria-current'))
		).toEqual([]);
	});

	it('folds into a button named for the open guide on a phone, which unfolds the list', async () => {
		await render(GuideList, { tool: 'localtoolbox', guides, current: 'install' });
		const fold = page.getByRole('button', { name: 'Guides: Installing localtoolbox' });
		await expect.element(list.getByRole('link', { name: 'Overview' })).not.toBeInTheDocument();

		await fold.click();

		await expect.element(fold).toHaveAttribute('aria-expanded', 'true');
		await expect.element(list.getByRole('link', { name: 'Overview' })).toBeVisible();
	});

	it('names only the list on its button when no guide is open', async () => {
		await render(GuideList, { tool: 'localtoolbox', guides });
		await expect.element(page.getByRole('button', { name: 'Guides', exact: true })).toBeInTheDocument();
	});

	it('folds the list again once a guide is picked', async () => {
		await render(GuideList, { tool: 'localtoolbox', guides, current: 'install' });
		const fold = page.getByRole('button', { name: 'Guides: Installing localtoolbox' });
		await fold.click();
		stayOnPage();

		await list.getByRole('link', { name: 'The player' }).click();

		await expect.element(fold).toHaveAttribute('aria-expanded', 'false');
	});
});

// Helpers

/** Keeps a link's click from navigating the test page away, after the list's own handler has seen it. */
function stayOnPage() {
	const stay = (event: MouseEvent) => event.preventDefault();

	window.addEventListener('click', stay);
	onTestFinished(() => window.removeEventListener('click', stay));
}
