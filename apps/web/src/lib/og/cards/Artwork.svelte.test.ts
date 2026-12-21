import { beforeEach, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { loadFonts } from '#lib/testing/fonts.ts';
import Artwork from './Artwork.svelte';
import { avatar } from './fixtures.ts';

beforeEach(loadFonts);

it('draws the picture at its size when there is one', async () => {
	const { container } = await render(Artwork, { src: avatar, name: 'Neon Tide', size: 120 });

	const img = container.querySelector('img');

	expect(img?.getAttribute('src')).toBe(avatar);
	expect(img?.getBoundingClientRect().width).toBe(120);
	expect(container.textContent).toBe('');
});

it("shows the name's initials without one", async () => {
	const screen = await render(Artwork, { src: null, name: 'Mira Okonkwo', size: 120 });

	await expect.element(screen.getByText('MO', { exact: true })).toBeVisible();
	expect(screen.container.querySelector('img')).toBeNull();
});
