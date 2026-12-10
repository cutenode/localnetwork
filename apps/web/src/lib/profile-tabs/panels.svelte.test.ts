import { page } from 'vitest/browser';
import { expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { neonProfile } from '#lib/testing/profiles.ts';
import Mixes from './Mixes.svelte';
import type { ProfileTabData } from './types.ts';

const tracklist = { $type: 'blob' as const, ref: { $link: 'bafkrei' }, mimeType: 'application/json', size: 1 };

it("links a mix's tracklist under the page's address, and leaves it out for a page with none", async () => {
	const profile = neonProfile({
		performer: { mixes: [{ title: 'Tidal Hours', url: 'https://soundcloud.com/neon/tidal-hours', tracklist }] }
	});

	const data: ProfileTabData = { profile, sets: undefined, dj: undefined, playsIn: null };

	const { unmount } = await render(Mixes, { data: { ...data, href: '/@neon.test' } });
	await expect.element(page.getByRole('link', { name: 'Tracklist' })).toHaveAttribute('href', '/@neon.test/mixes/1');
	await unmount();

	await render(Mixes, { data });
	await expect.element(page.getByRole('button', { name: 'Play Tidal Hours' })).toBeInTheDocument();
	expect(page.getByRole('link', { name: 'Tracklist' }).elements()).toHaveLength(0);
});
