import { expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { set } from './fixtures.ts';
import SetCard from './SetCard.svelte';

it('shows who played it, when and where, and its first named tracks in place', async () => {
	const screen = await render(SetCard, set);

	await expect.element(screen.getByText('Neon Tide')).toBeVisible();
	await expect.element(screen.getByText('Closing at Halle Nord')).toBeVisible();
	await expect.element(screen.getByText('Sat 12 Sept 2026')).toBeVisible();
	await expect.element(screen.getByText('Halle Nord, Berlin · 31 tracks')).toBeVisible();
	await expect.element(screen.getByText('4', { exact: true })).toBeVisible();
	await expect.element(screen.getByText('Signal Path')).toBeVisible();
	await expect.element(screen.getByText('Ferrule', { exact: true })).toBeVisible();
});

it('shows only the first three tracks, and a track with no artist alone', async () => {
	const screen = await render(SetCard, { ...set, tracks: [{ n: 9, title: 'Undertow', artist: '' }, ...set.tracks] });

	await expect.element(screen.getByText('Undertow')).toBeVisible();
	await expect.element(screen.getByText('Night Bus')).toBeVisible();
	await expect.element(screen.getByText('Signal Path')).not.toBeInTheDocument();
});

it('leaves out a missing place and track list, with initials for the DJ', async () => {
	const screen = await render(SetCard, { ...set, avatar: null, place: null, count: 1, tracks: [] });

	await expect.element(screen.getByText('NT', { exact: true })).toBeVisible();
	await expect.element(screen.getByText('1 track', { exact: true })).toBeVisible();
	await expect.element(screen.getByText('Night Bus')).not.toBeInTheDocument();
});
