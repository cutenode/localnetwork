import { expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import EventCard from './EventCard.svelte';
import { event } from './fixtures.ts';

it('shows its night, party, name, place and the first of its lineup over its cover', async () => {
	const screen = await render(EventCard, event);

	await expect.element(screen.getByText('Sat 14 Nov')).toBeVisible();
	await expect.element(screen.getByText('Tidal Hours', { exact: true })).toBeVisible();
	await expect.element(screen.getByText('Tidal Hours: Winter')).toBeVisible();
	await expect.element(screen.getByText('Halle Nord, Berlin')).toBeVisible();
	await expect.element(screen.getByText('Ferrule')).toBeVisible();
	// Five in the lineup: three faces, then the rest counted.
	await expect.element(screen.getByText('Kiln')).not.toBeInTheDocument();
	await expect.element(screen.getByText('+2 more')).toBeVisible();
	expect(screen.container.querySelector('img')?.getAttribute('src')).toBe(event.cover.src);
	await expect.element(screen.getByText('Cancelled')).not.toBeInTheDocument();
});

it('shows four faces with no count when four play', async () => {
	const screen = await render(EventCard, { ...event, lineup: event.lineup.slice(0, 4) });

	await expect.element(screen.getByText('Kiln')).toBeVisible();
	await expect.element(screen.getByText(/more$/)).not.toBeInTheDocument();
});

it('says when it is cancelled, and leaves out a missing place and lineup', async () => {
	const screen = await render(EventCard, { ...event, cancelled: true, place: null, lineup: [] });

	await expect.element(screen.getByText('Cancelled')).toBeVisible();
	await expect.element(screen.getByText('Tidal Hours: Winter')).toHaveStyle({ textDecorationLine: 'line-through' });
	await expect.element(screen.getByText('Halle Nord, Berlin')).not.toBeInTheDocument();
	await expect.element(screen.getByText('Neon Tide')).not.toBeInTheDocument();
});
