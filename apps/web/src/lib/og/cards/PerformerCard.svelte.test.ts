import { expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { nextGig, performer, waveform } from './fixtures.ts';
import PerformerCard from './PerformerCard.svelte';

const waves = (container: HTMLElement) => container.querySelectorAll('svg[viewBox="0 0 528 100"]').length;

it('shows their picture, what and where they are, and four tags', async () => {
	const screen = await render(PerformerCard, performer);

	await expect.element(screen.getByText('Neon Tide')).toBeVisible();
	await expect.element(screen.getByText('Solo DJ · Berlin')).toBeVisible();
	await expect.element(screen.getByText('dub techno')).toBeVisible();
	expect([...screen.container.querySelectorAll('img')].map((img) => img.getAttribute('src'))).toContain(
		performer.avatar
	);
	await expect.element(screen.getByText('Next gig')).not.toBeInTheDocument();
	expect(waves(screen.container)).toBe(0);
});

it('adds their next gig and latest mix, with room for three tags', async () => {
	const screen = await render(PerformerCard, { ...performer, nextGig, waveform });

	await expect.element(screen.getByText('Next gig')).toBeVisible();
	await expect.element(screen.getByText('Sat 14 Nov')).toBeVisible();
	await expect.element(screen.getByText(nextGig.place)).toBeVisible();
	await expect.element(screen.getByText('ambient')).toBeVisible();
	await expect.element(screen.getByText('dub techno')).not.toBeInTheDocument();
	expect(waves(screen.container)).toBe(1);
});

it('shows their initials and only what it knows of an unclaimed page', async () => {
	const screen = await render(PerformerCard, { ...performer, city: '', tags: [], avatar: null });

	await expect.element(screen.getByText('NT', { exact: true })).toBeVisible();
	await expect.element(screen.getByText('Solo DJ', { exact: true })).toBeVisible();
	await expect.element(screen.getByText('techno', { exact: true })).not.toBeInTheDocument();
});
