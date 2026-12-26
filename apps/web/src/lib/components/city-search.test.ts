import { render } from 'svelte/server';
import { describe, expect, it } from 'vitest';
import CitySearch from './CitySearch.svelte';

// Server tests import CitySearch through the forms that hold it, which only show it once scripts run.
describe('CitySearch on the server', () => {
	it('labels its combobox and asks for a city', () => {
		const { body } = render(CitySearch, { props: { id: 'city', label: 'Based in', onpick: () => {} } });

		expect(body).toMatch(/<label class="label" for="city">Based in<\/label>/);
		expect(body).toMatch(/<input[^>]*id="city"[^>]*role="combobox"[^>]*placeholder="Start typing a city…"/);
	});

	it('keeps a hidden label for screen readers', () => {
		const { body } = render(CitySearch, {
			props: { id: 'book-search', label: 'Add a city you book in', hideLabel: true, onpick: () => {} }
		});

		expect(body).toMatch(/<label class="sr-only" for="book-search">Add a city you book in<\/label>/);
	});
});
