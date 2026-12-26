import { render } from 'svelte/server';
import { describe, expect, it } from 'vitest';
import PromoterFields from './PromoterFields.svelte';

// Without scripts the rows are plain boxes and nothing adds one, so the page has to bring the empty row to type into.
describe('PromoterFields without scripts', () => {
	it('has one empty row with no saved cities', () => {
		expect(cityBoxes([])).toEqual(['']);
	});

	it('follows the saved cities with an empty row to add one', () => {
		expect(
			cityBoxes([
				{ city: 'Berlin', region: '', country: 'DE' },
				{ city: 'Leipzig', region: 'Saxony', country: 'DE' }
			])
		).toEqual(['Berlin', 'Leipzig', '']);
	});

	it('adds no empty row once twelve cities are saved', () => {
		const cities = Array.from({ length: 12 }, (_, n) => ({ city: `City ${n}`, region: '', country: 'DE' }));

		expect(cityBoxes(cities)).toEqual(cities.map(({ city }) => city));
	});
});

// Helpers

/** The value of each "City you book in" box PromoterFields renders on the server for these saved cities, in order. */
function cityBoxes(cities: { city: string; region: string; country: string }[]) {
	const { body } = render(PromoterFields, { props: { values: { cities } } });

	return [...body.matchAll(/<input[^>]*aria-label="City you book in"[^>]*>/g)].map(
		([input]) => /value="([^"]*)"/.exec(input)?.[1]
	);
}
