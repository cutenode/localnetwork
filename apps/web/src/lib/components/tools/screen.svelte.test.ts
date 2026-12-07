import { page } from 'vitest/browser';
import { describe, expect, it, onTestFinished } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { capture } from '#lib/testing/tools.ts';
import Screen from './Screen.svelte';
// Which capture is showing is down to the site's classes.
import '../../../routes/layout.css';

const drives = capture('The drives view');

// Never answers (192.0.2.1 is reserved for documentation), so it loads only when a test says so.
const slow = capture('The slow view', { src: 'http://192.0.2.1/slow.png' });

describe('Screen', () => {
	it('keeps the last capture up while the picked one loads', async () => {
		holdLoading('The slow view');
		const { rerender } = await render(Screen, { captures: [drives, slow], selected: 0 });

		await rerender({ selected: 1 });

		await expect.element(page.getByRole('img', { name: 'The slow view', includeHidden: true })).toBeInTheDocument();
		await expect.element(page.getByRole('img', { name: 'The drives view' })).toBeVisible();
		await expect.element(page.getByRole('img', { name: 'The slow view' })).not.toBeInTheDocument();
	});

	it('swaps in the picked capture once it loads', async () => {
		const release = holdLoading('The slow view');
		const { rerender } = await render(Screen, { captures: [drives, slow], selected: 0 });
		await rerender({ selected: 1 });
		const loading = page.getByRole('img', { name: 'The slow view', includeHidden: true });
		await expect.element(loading).toBeInTheDocument();

		release();
		loading.element().dispatchEvent(new Event('load'));

		await expect.element(page.getByRole('img', { name: 'The slow view' })).toBeVisible();
		await expect.element(page.getByRole('img', { name: 'The drives view' })).not.toBeInTheDocument();
	});

	it('swaps in a capture that fails to load, keeping its alt text', async () => {
		const broken = capture('The broken view', { src: 'data:image/png;base64,AAAA' });
		const { rerender } = await render(Screen, { captures: [drives, broken], selected: 0 });

		await rerender({ selected: 1 });

		await expect.element(page.getByRole('img', { name: 'The broken view' })).toHaveAttribute('alt', 'The broken view');
		await expect.element(page.getByRole('img', { name: 'The drives view' })).not.toBeInTheDocument();
	});
});

// Helpers

/**
 * Holds back the load and error events of the image with `alt`, as a slow network would, until the test ends or the
 * returned release.
 */
function holdLoading(alt: string) {
	const hold = (event: Event) => {
		if (event.target instanceof HTMLImageElement && event.target.alt === alt) event.stopImmediatePropagation();
	};

	const release = () => {
		document.removeEventListener('load', hold, true);
		document.removeEventListener('error', hold, true);
	};

	document.addEventListener('load', hold, true);
	document.addEventListener('error', hold, true);
	onTestFinished(release);

	return release;
}
