import { expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { listed } from './fixtures.ts';
import SiteCard from './SiteCard.svelte';

it("shows the homepage's headline and lede, and how many DJs are listed", async () => {
	const screen = await render(SiteCard, { listed });

	await expect.element(screen.getByText(/^\w+ your \w+\.$/)).toBeVisible();
	await expect.element(screen.getByText(/^Promoters find DJs/)).toBeVisible();
	await expect.element(screen.getByText('128 DJs in 14 cities so far')).toBeVisible();
});

it('counts one DJ in one city', async () => {
	const screen = await render(SiteCard, { listed: { djs: 1, cities: 1 } });

	await expect.element(screen.getByText('1 DJ in 1 city so far')).toBeVisible();
});

it.each([null, { djs: 0, cities: 0 }])('leaves the count out with none listed (%o)', async (none) => {
	const screen = await render(SiteCard, { listed: none });

	await expect.element(screen.getByText(/^Promoters find DJs/)).toBeVisible();
	await expect.element(screen.getByText(/so far$/)).not.toBeInTheDocument();
});
