import { beforeEach, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { loadFonts } from '#lib/testing/fonts.ts';
import { venue } from './fixtures.ts';
import SpaceCard from './SpaceCard.svelte';

beforeEach(loadFonts);

const pictureWidth = (container: HTMLElement) =>
	[...container.querySelectorAll('img')]
		.find((img) => img.getAttribute('src') === venue.picture)
		?.getBoundingClientRect().width;

it('shows its picture, name, kind, place and next nights, each with who puts it on', async () => {
	const screen = await render(SpaceCard, venue);

	await expect.element(screen.getByText('Halle Nord')).toBeVisible();
	await expect.element(screen.getByText('Venue')).toBeVisible();
	await expect.element(screen.getByText(venue.place)).toBeVisible();
	await expect.element(screen.getByText('Fri 20 Nov')).toBeVisible();
	await expect.element(screen.getByText('Neon Tide crew')).toBeVisible();
	await expect.element(screen.getByText('Closing Party')).toBeVisible();
	expect(pictureWidth(screen.container)).toBe(216);
});

it('draws its picture larger with no nights, and leaves out a missing place', async () => {
	const screen = await render(SpaceCard, { ...venue, place: '', nights: [] });

	await expect.element(screen.getByText('Halle Nord')).toBeVisible();
	await expect.element(screen.getByText('Tidal Hours')).not.toBeInTheDocument();
	await expect.element(screen.getByText('Nordufer', { exact: false })).not.toBeInTheDocument();
	expect(pictureWidth(screen.container)).toBe(360);
});

it("shows a party's initials without a picture", async () => {
	const screen = await render(SpaceCard, { ...venue, name: 'Tidal Hours', kind: 'Party', picture: null });

	await expect.element(screen.getByText('TH', { exact: true })).toBeVisible();
});
