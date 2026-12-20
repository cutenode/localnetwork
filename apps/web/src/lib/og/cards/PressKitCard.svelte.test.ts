import { expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { LIFT, type Lifted } from '../pixels.ts';
import { performer, photo } from './fixtures.ts';
import PressKitCard from './PressKitCard.svelte';

const headline = 'Rolling techno from the Berlin underground';

it("shows the performer's name and the kit's headline over its photo", async () => {
	const screen = await render(PressKitCard, { performer, headline, photo });

	await expect.element(screen.getByText('Neon Tide')).toBeVisible();
	await expect.element(screen.getByText(headline)).toBeVisible();
	expect(screen.container.querySelector('img')?.getAttribute('src')).toBe(photo);
	// The photo stands in for the performer's own card.
	await expect.element(screen.getByText('Solo DJ · Berlin')).not.toBeInTheDocument();
});

it('leaves out a missing headline', async () => {
	const screen = await render(PressKitCard, { performer, headline: null, photo });

	await expect.element(screen.getByText('Neon Tide')).toBeVisible();
	await expect.element(screen.getByText(headline)).not.toBeInTheDocument();
});

it("shows the performer's card without a photo", async () => {
	const screen = await render(PressKitCard, { performer, headline, photo: null });

	await expect.element(screen.getByText('Solo DJ · Berlin')).toBeVisible();
	await expect.element(screen.getByText('techno', { exact: true })).toBeVisible();
	await expect.element(screen.getByText(headline)).not.toBeInTheDocument();
});

it("hands its photo and halftone to a clip's renderer, which draws them instead", async () => {
	const lifted: Lifted[] = [];

	const screen = await render(PressKitCard, {
		props: { performer, headline, photo },
		context: new Map([[LIFT, (backdrop: Lifted) => lifted.push(backdrop)]])
	});

	await expect.element(screen.getByText(headline)).toBeVisible();
	expect([...screen.container.querySelectorAll('img')].map((img) => img.getAttribute('src'))).not.toContain(photo);
	expect(lifted).toHaveLength(1);
	const [backdrop] = lifted;

	expect('picture' in backdrop && backdrop.picture).toBe(photo);
	expect('svg' in backdrop && backdrop.svg(0, [])).toMatch(/^<svg [^>]*width="1200" height="630"/);
});
