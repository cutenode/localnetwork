import { page } from 'vitest/browser';
import { expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import Mixes from './Mixes.svelte';
import Shows from './Shows.svelte';
import type { ProfileTabData } from './types.ts';

/** A page whose streamed parts haven't arrived, or whose directory is offline. */
const nothing: ProfileTabData = { profile: null, sets: undefined, dj: undefined, shows: null };

const tracklist = { $type: 'blob' as const, ref: { $link: 'bafkrei' }, mimeType: 'application/json', size: 1 };

it('draws an empty panel for a part that is offline', async () => {
	const shows = await render(Shows, { data: nothing });
	await expect.element(page.getByText('No shows coming up')).toBeVisible();
	await shows.unmount();

	await render(Mixes, { data: nothing });
	expect(page.getByRole('button', { name: /^Play/ }).elements()).toHaveLength(0);
});

it("links a mix's tracklist under the page's address, and leaves it out for a page with none", async () => {
	const profile = {
		record: {
			basics: { name: 'Neon Tide' },
			performer: { mixes: [{ title: 'Tidal Hours', url: 'https://soundcloud.com/neon/tidal-hours', tracklist }] }
		}
	};

	const { unmount } = await render(Mixes, { data: { ...nothing, profile, href: '/@neon.test' } });
	await expect.element(page.getByRole('link', { name: 'Tracklist' })).toHaveAttribute('href', '/@neon.test/mixes/1');
	await unmount();

	await render(Mixes, { data: { ...nothing, profile } });
	await expect.element(page.getByRole('button', { name: 'Play Tidal Hours' })).toBeInTheDocument();
	expect(page.getByRole('link', { name: 'Tracklist' }).elements()).toHaveLength(0);
});
