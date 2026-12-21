import { expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import ArtistCard from './ArtistCard.svelte';
import { longName } from './fixtures.ts';

const tracks = [
	{ title: 'Night Bus', supports: 9 },
	{ title: 'Low Tide (Dub)', supports: 1 },
	{ title: 'Signal Path', supports: 4 },
	{ title: 'Undertow', supports: 2 }
];

it('shows who played the artist and their top three tracks with their plays', async () => {
	const screen = await render(ArtistCard, { name: 'Ferrule', djCount: 12, tracks });

	await expect.element(screen.getByText('Artist', { exact: true })).toBeVisible();
	await expect.element(screen.getByText('Ferrule')).toBeVisible();
	await expect.element(screen.getByText('Played by 12 DJs on Local Network')).toBeVisible();
	await expect.element(screen.getByText('Night Bus')).toBeVisible();
	await expect.element(screen.getByText('9 plays')).toBeVisible();
	await expect.element(screen.getByText('1 play', { exact: true })).toBeVisible();
	await expect.element(screen.getByText('Undertow')).not.toBeInTheDocument();
});

it('has no track list without tracks, and fits a long name', async () => {
	const screen = await render(ArtistCard, { name: longName, djCount: 1, tracks: [] });

	await expect.element(screen.getByText(longName)).toBeVisible();
	await expect.element(screen.getByText('Played by 1 DJ on Local Network')).toBeVisible();
	await expect.element(screen.getByText(/plays?$/)).not.toBeInTheDocument();
});
