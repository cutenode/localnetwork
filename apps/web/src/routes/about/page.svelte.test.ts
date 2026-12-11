import { page } from 'vitest/browser';
import { expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import Page from './+page.svelte';

it('credits each place dataset with its license, GeoNames first for the city search', async () => {
	await render(Page, {});

	await expect.element(page.getByRole('heading', { name: 'Place data' })).toBeVisible();
	const items = page.getByRole('listitem').filter({ hasText: /GeoNames|OpenStreetMap|Foursquare/ });
	await expect.element(items.nth(0)).toHaveTextContent('GeoNames via Open-Meteo, CC BY 4.0');
	await expect.element(items.nth(1)).toHaveTextContent('© OpenStreetMap contributors, under the Open Database License');
	await expect.element(items.nth(2)).toHaveTextContent('Foursquare OS Places, Apache 2.0');

	for (const [name, href] of [
		['GeoNames', 'https://www.geonames.org/'],
		['CC BY 4.0', 'https://creativecommons.org/licenses/by/4.0/'],
		['Open-Meteo', 'https://open-meteo.com/'],
		['OpenStreetMap contributors', 'https://www.openstreetmap.org/copyright'],
		['Open Database License', 'https://opendatacommons.org/licenses/odbl/'],
		['Apache 2.0', 'https://www.apache.org/licenses/LICENSE-2.0']
	])
		await expect.element(page.getByRole('link', { name, exact: true })).toHaveAttribute('href', href);
});
