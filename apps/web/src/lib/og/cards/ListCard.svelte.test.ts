import { expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import ListCard from './ListCard.svelte';
import { charts, djs, shows } from './fixtures.ts';

it('ranks its rows, each with its note and count', async () => {
	const screen = await render(ListCard, charts);

	await expect.element(screen.getByText('Charts')).toBeVisible();
	await expect.element(screen.getByText(charts.summary)).toBeVisible();
	await expect.element(screen.getByText('1', { exact: true })).toBeVisible();
	await expect.element(screen.getByText('Night Bus')).toBeVisible();
	await expect.element(screen.getByText('14 plays')).toBeVisible();
	await expect.element(screen.getByText('Undertow')).toBeVisible();
});

it('leads each row with its night, with no count', async () => {
	const screen = await render(ListCard, shows);

	await expect.element(screen.getByText('Wed 9 Dec')).toBeVisible();
	await expect.element(screen.getByText('Neon Tide at Café Oto')).toBeVisible();
	await expect.element(screen.getByText('London')).toBeVisible();
});

it('leaves the lead out when the list has none', async () => {
	const screen = await render(ListCard, djs);

	await expect.element(screen.getByText('Berlin')).toBeVisible();
	await expect.element(screen.getByText('42 DJs')).toBeVisible();
	await expect.element(screen.getByText('1', { exact: true })).not.toBeInTheDocument();
});

it('says so when there are no rows', async () => {
	const screen = await render(ListCard, { ...charts, rows: [] });

	await expect.element(screen.getByText('Nothing played in that time yet.')).toBeVisible();
	await expect.element(screen.getByText('Night Bus')).not.toBeInTheDocument();
});
