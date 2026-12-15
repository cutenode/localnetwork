import { page } from 'vitest/browser';
import { afterEach, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { stubFormAction } from '#lib/testing/form-action.ts';
import type { VenuePlaces } from '#lib/venues.ts';
import VenuePlaceSuggestions from './VenuePlaceSuggestions.svelte';

const ELSEWHERE: VenuePlaces = {
	space: 'at:space/did:plc:root/computer.localnetwork.space.venue/3elsewhere',
	name: 'Elsewhere',
	locality: 'New York',
	country: 'US',
	places: [
		{ osm: 'W279780209', name: 'Elsewhere', street: '599 Johnson Avenue', locality: 'Brooklyn', country: 'US' },
		{ osm: 'N12003166105', name: 'Elsewhere', country: 'RU' }
	]
};

afterEach(() => {
	vi.unstubAllGlobals();
});

it("lists each venue's places with where they are and a link to check them on OpenStreetMap", async () => {
	await render(VenuePlaceSuggestions, { venues: [ELSEWHERE] });

	await expect.element(page.getByRole('heading', { name: 'Elsewhere' })).toBeVisible();
	await expect.element(page.getByText('New York, US')).toBeVisible();

	await expect.element(page.getByRole('list', { name: 'Places for Elsewhere' })).toBeVisible();
	await expect.element(page.getByText('599 Johnson Avenue, Brooklyn, US', { exact: false })).toBeVisible();
	// With no street or city, the place's buttons name just its country.
	await expect.element(page.getByRole('button', { name: 'Confirm Elsewhere, RU' })).toBeVisible();
	const links = page.getByRole('link', { name: 'OpenStreetMap' });
	await expect.element(links.nth(0)).toHaveAttribute('href', 'https://www.openstreetmap.org/way/279780209');
	await expect.element(links.nth(1)).toHaveAttribute('href', 'https://www.openstreetmap.org/node/12003166105');
});

it.each(['Confirm', 'Dismiss'])('sends the venue and place a %s button names', async (verb) => {
	const server = stubFormAction();
	await render(VenuePlaceSuggestions, { venues: [ELSEWHERE] });

	await page.getByRole('button', { name: `${verb} Elsewhere, RU` }).click();

	await expect
		.poll(() => server.sent.map((body) => [body.get('space'), body.get('osm')]))
		.toEqual([[ELSEWHERE.space, 'N12003166105']]);
	expect(server.urls).toEqual([expect.stringContaining(`?/${verb.toLowerCase()}`)]);
	server.answer();
});

it('says when there are no places to check', async () => {
	await render(VenuePlaceSuggestions, { venues: [] });

	await expect.element(page.getByText('No places to check.')).toBeVisible();
});
