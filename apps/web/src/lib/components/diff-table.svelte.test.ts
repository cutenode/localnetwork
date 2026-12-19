import { page } from 'vitest/browser';
import { beforeEach, describe, expect, it, onTestFinished } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { loadFonts } from '#lib/testing/fonts.ts';
import DiffTable from './DiffTable.svelte';
// The table only runs past its box with the site's CSS on it.
import '../../routes/layout.css';

beforeEach(loadFonts);

describe('DiffTable', () => {
	it('says when it runs past the edge, and takes a fade away at the end', async () => {
		// Nothing here waits on the test server, as resizing the page and loading the web fonts do: in CI this test timed
		// out twice while the whole run stalled for a minute or more (LOC-1337). A phone-wide box stands in for the phone.
		const phone = document.body.appendChild(document.createElement('div'));
		phone.style.width = '320px';
		onTestFinished(() => phone.remove());

		// Measuring must not resize what it watches, or the browser reports a ResizeObserver loop.
		const loops: string[] = [];

		const onError = (event: ErrorEvent) => {
			if (event.message.includes('ResizeObserver')) loops.push(event.message);
		};

		window.addEventListener('error', onError);
		onTestFinished(() => window.removeEventListener('error', onError));

		const after = 'Late-night jungle and a long run of records nobody else in the city owns on vinyl';
		await render(
			DiffTable,
			{ changes: [{ field: 'profile.bookingAndTravelPreferences.description', after }] },
			{ baseElement: phone }
		);

		const box = page.getByRole('region', { name: 'Changes' });
		await expect.element(page.getByText('Scroll sideways to see it all')).toBeVisible();
		await expect.element(box).toHaveAttribute('tabindex', '0');
		await expect.element(box).toHaveClass(/mask-r-from/);

		// Kept scrolled to the end: the web fonts can land after a scroll and widen the table, which rightly brings the
		// fade back.
		const toEnd = new ResizeObserver(() => box.element().scrollTo({ left: box.element().scrollWidth }));
		toEnd.observe(page.getByRole('table').element());
		onTestFinished(() => toEnd.disconnect());

		await expect.element(box).not.toHaveClass(/mask-r-from/);
		await expect.element(page.getByText('Scroll sideways to see it all')).toBeVisible();
		expect(loops).toEqual([]);
	});
	it('stays quiet when everything fits', async () => {
		await render(DiffTable, { changes: [{ field: 'name', before: 'A', after: 'B' }] });

		await expect.element(page.getByRole('region', { name: 'Changes' })).not.toHaveAttribute('tabindex');
		await expect.element(page.getByText('Scroll sideways to see it all')).not.toBeInTheDocument();
	});
});
