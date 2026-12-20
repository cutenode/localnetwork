import { createRawSnippet } from 'svelte';
import { beforeEach, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { loadFonts } from '#lib/testing/fonts.ts';
import CardPreview from './CardPreview.svelte';

beforeEach(loadFonts);

const card = createRawSnippet(() => ({ render: () => '<div style="width: 1200px; height: 630px;">Neon Tide</div>' }));

const drawn = () => page.getByText('Neon Tide').element().getBoundingClientRect();

it('scales a card down to the width it has, keeping its shape', async () => {
	await page.viewport(600, 800);
	await render(CardPreview, { children: card });

	await expect.poll(() => Math.round(drawn().width)).toBeLessThanOrEqual(600);
	const { width, height } = drawn();

	expect(Math.round((width / height) * 100)).toBe(Math.round((1200 / 630) * 100));
});

it('shows a card at its own size when there is room for it', async () => {
	await page.viewport(1400, 800);
	await render(CardPreview, { children: card });

	await expect.poll(() => drawn().width).toBe(1200);
	expect(drawn().height).toBe(630);
});
