import { createRawSnippet } from 'svelte';
import { beforeEach, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { loadFonts } from '#lib/testing/fonts.ts';
import { LIFT } from '../pixels.ts';
import CardFrame from './CardFrame.svelte';
// Drawn with the site's CSS as the stories are: its reset sizes boxes with their padding inside, as Satori's layout does.
import '../../../routes/layout.css';

beforeEach(loadFonts);

const html = (markup: string) => createRawSnippet(() => ({ render: () => markup }));

it("draws what it's given over the site's footer, at the card's size", async () => {
	const screen = await render(CardFrame, { children: html('<h1>Neon Tide</h1>') });

	await expect.element(screen.getByRole('heading', { name: 'Neon Tide' })).toBeVisible();
	await expect.element(screen.getByText('Local Network', { exact: true })).toBeVisible();
	await expect.element(screen.getByText('localnetwork.computer')).toBeVisible();
	const card = screen.container.firstElementChild!.getBoundingClientRect();

	expect([card.width, card.height]).toEqual([1200, 630]);
});

it('puts the background under everything when there is one', async () => {
	const screen = await render(CardFrame, {
		children: html('<h1>Neon Tide</h1>'),
		background: html('<p>Press photo</p>')
	});

	await expect.element(screen.getByText('Press photo')).toBeInTheDocument();
	await expect.element(screen.getByRole('heading', { name: 'Neon Tide' })).toBeVisible();
});

it("draws on the canvas's ink, or leaves it clear for a clip that draws the backdrop itself", async () => {
	const canvas = (container: HTMLElement) => getComputedStyle(container.firstElementChild!).backgroundColor;

	const card = await render(CardFrame, { children: html('<h1>Neon Tide</h1>') });

	expect(canvas(card.container)).toBe('rgb(7, 8, 13)');

	const clip = await render(CardFrame, {
		props: { children: html('<h1>Neon Tide</h1>') },
		context: new Map([[LIFT, () => {}]])
	});

	expect(canvas(clip.container)).toBe('rgba(0, 0, 0, 0)');
});
