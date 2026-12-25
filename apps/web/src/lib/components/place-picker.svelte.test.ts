import { page, userEvent } from 'vitest/browser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import type { Place } from '#lib/places.ts';
import { renderInForm } from '#lib/testing/forms.ts';
import { serveSearch } from '#lib/testing/search.ts';
import { refusedControl, writeFields } from './edit/fields.ts';
import PlacePicker from './PlacePicker.svelte';

const serve = (answers: Record<string, Place[]>) => serveSearch('places', answers);

const leipzig: Place = {
	label: 'Leipzig, Saxony, Germany',
	city: 'Leipzig',
	region: 'Saxony',
	country: 'DE',
	latE6: 51_339_700,
	lngE6: 12_373_100
};

const lisbon: Place = {
	label: 'Lisbon, Portugal',
	city: 'Lisbon',
	country: 'PT',
	latE6: 38_722_300,
	lngE6: -9_139_300
};

const search = () => page.getByRole('combobox', { name: 'City' });

const posted = (name: string) => document.querySelector<HTMLInputElement>(`input[name=${name}]`)?.value;

const place = () => ['city', 'region', 'country', 'latE6', 'lngE6'].map(posted);

const MISSING = 'Pick a city from the search to enable distance search.';

afterEach(() => vi.unstubAllGlobals());

describe('PlacePicker', () => {
	it('starts on the city search, posting no place', async () => {
		await render(PlacePicker);

		await expect.element(search()).toHaveValue('');
		expect(place()).toEqual(['', '', '', '', '']);
		await expect.element(page.getByText(MISSING)).not.toBeInTheDocument();
	});

	it('shows a picked city on one line with Change, and posts it with its coordinates', async () => {
		const asked = serve({ Leip: [leipzig] });
		await render(PlacePicker);

		await search().fill('Leip');
		await page.getByRole('option', { name: 'Leipzig, Saxony, Germany' }).click();

		expect(asked).toEqual(['/api/places?q=Leip']);
		await expect.element(page.getByText('Leipzig, Germany')).toBeVisible();
		await expect.element(search()).not.toBeInTheDocument();
		await expect.element(page.getByRole('button', { name: 'Change' })).toBeVisible();
		expect(place()).toEqual(['Leipzig', 'Saxony', 'DE', '51339700', '12373100']);
		await expect.element(page.getByText(MISSING)).not.toBeInTheDocument();
	});

	it('shows a saved place on one line, its country named, and says when it has no point from the search', async () => {
		await render(PlacePicker, { values: { city: 'Shanghai', region: 'Shanghai Municipality', country: 'CN' } });

		await expect.element(page.getByText('Shanghai, China')).toBeVisible();
		await expect.element(page.getByText(`${MISSING} Change opens the search.`, { exact: true })).toBeVisible();
	});

	it('changes to another city, clearing the region a place without one leaves behind', async () => {
		serve({ Lis: [lisbon] });
		await render(PlacePicker, { values: { city: 'Leipzig', region: 'Saxony', country: 'DE' } });

		await page.getByRole('button', { name: 'Change' }).click();
		await expect.element(search()).toHaveFocus();
		await search().fill('Lis');
		await page.getByRole('option', { name: 'Lisbon, Portugal' }).click();

		await expect.element(page.getByText('Lisbon, Portugal')).toBeVisible();
		expect(place()).toEqual(['Lisbon', '', 'PT', '38722300', '-9139300']);
	});

	it('keeps the city it had when changing is called off', async () => {
		await render(PlacePicker, { values: { city: 'Leipzig', region: 'Saxony', country: 'DE' } });

		await page.getByRole('button', { name: 'Change' }).click();
		expect(place().slice(0, 3)).toEqual(['Leipzig', 'Saxony', 'DE']);
		await page.getByRole('button', { name: 'Keep Leipzig' }).click();

		await expect.element(page.getByText('Leipzig, Germany')).toBeVisible();
		await expect.element(page.getByRole('button', { name: 'Change' })).toHaveFocus();
	});

	it('removes a place that may be left out, and has no remove for one that may not', async () => {
		const { rerender } = await render(PlacePicker, {
			values: { city: 'Leipzig', country: 'DE' },
			required: false,
			label: 'Based in'
		});

		await page.getByRole('button', { name: 'Remove Leipzig' }).click();

		await expect.element(page.getByRole('combobox', { name: 'Based in' })).toBeVisible();
		await expect.element(page.getByRole('combobox', { name: 'Based in' })).toHaveFocus();
		expect(place()).toEqual(['', '', '', '', '']);

		await rerender({ values: { city: 'Leipzig', country: 'DE' }, required: true });
		expect(page.getByRole('button', { name: /^Remove/ }).elements()).toHaveLength(0);
	});

	it('types a city the search does not find into boxes of its own, and goes back to the search', async () => {
		serve({});
		await render(PlacePicker);

		await page.getByRole('button', { name: 'Type it in yourself' }).click();
		await expect.element(page.getByRole('textbox', { name: 'City' })).toHaveFocus();
		await page.getByRole('textbox', { name: 'City' }).fill('Kaskinen');
		await page.getByLabelText('Region / state').fill('Ostrobothnia');
		await page.getByLabelText('Country').fill('FI');

		expect(place()).toEqual(['Kaskinen', 'Ostrobothnia', 'FI', '', '']);
		await expect.element(page.getByText(MISSING)).toBeVisible();
		await expect.element(page.getByText('Country is its two-letter code, like US or DE.')).toBeVisible();
		await expect
			.element(page.getByLabelText('Country'))
			.toHaveAccessibleDescription('Country is its two-letter code, like US or DE.');

		await page.getByRole('button', { name: 'Search for the city instead' }).click();
		await expect.element(search()).toHaveFocus();
		await page.getByRole('button', { name: 'Keep Kaskinen' }).click();
		await expect.element(page.getByText('Kaskinen, Finland')).toBeVisible();
	});

	it('drops picked coordinates once the place is edited by hand', async () => {
		await render(PlacePicker, { values: { city: 'Berlin', country: 'DE', latE6: 52_520_000, lngE6: 13_405_000 } });

		expect([posted('latE6'), posted('lngE6')]).toEqual(['52520000', '13405000']);
		await page.getByRole('button', { name: 'Change' }).click();
		await page.getByRole('button', { name: 'Type it in yourself' }).click();
		await page.getByRole('textbox', { name: 'City' }).fill('Potsdam');

		expect([posted('latE6'), posted('lngE6')]).toEqual(['', '']);
		await expect.element(page.getByText(MISSING)).toBeVisible();
	});

	it('shows a place a restored draft writes into its fields', async () => {
		const { form } = await renderInForm(PlacePicker, { values: { city: 'Leipzig', country: 'DE' } });

		writeFields(form, [
			['city', 'Lisbon'],
			['country', 'PT']
		]);

		await expect.element(page.getByText('Lisbon, Portugal')).toBeVisible();
	});

	it('holds the form back while the search has text in it that was not picked', async () => {
		serve({ Lis: [lisbon] });
		const { form } = await renderInForm(PlacePicker, { required: false, label: 'Based in' });

		await page.getByRole('combobox', { name: 'Based in' }).fill('Lis');
		expect(form.checkValidity()).toBe(false);
		await page.getByRole('option', { name: 'Lisbon, Portugal' }).click();

		expect(form.checkValidity()).toBe(true);
	});

	it('lands a refused place on Change while the place shows on its line', async () => {
		const { form } = await renderInForm(PlacePicker, { values: { city: 'Leipzig', country: 'DE' } });

		expect(refusedControl(form, { name: 'city', row: 0 })).toBe(page.getByRole('button', { name: 'Change' }).element());
	});

	it('offers no typing in where a place has to come from the search', async () => {
		await render(PlacePicker, { needsPoint: true });

		await expect.element(search()).toBeVisible();
		expect(page.getByRole('button', { name: 'Type it in yourself' }).elements()).toHaveLength(0);
	});

	it('says what to do with unpicked text, leaving out typing in where it is not offered', async () => {
		serve({});
		const { rerender } = await render(PlacePicker);
		const unpicked = () => document.querySelector<HTMLInputElement>('input[role=combobox]')?.validationMessage;

		await search().fill('Kaskinen');
		expect(unpicked()).toBe('Pick a city from the list, or type it in yourself.');

		await rerender({ needsPoint: true });
		expect(unpicked()).toBe('Pick a city from the list.');
	});

	it('tells the form a city was picked, as typing would', async () => {
		serve({ Lis: [lisbon] });
		const { form } = await renderInForm(PlacePicker, {});
		const heard: string[] = [];
		form.addEventListener('input', () => heard.push(posted('city') ?? ''));

		await search().fill('Lis');
		heard.length = 0;
		await page.getByRole('option', { name: 'Lisbon, Portugal' }).click();

		await expect.poll(() => heard).toEqual(['Lisbon']);
	});

	it('says it is searching until the answer comes', async () => {
		let answer: (response: Response) => void = () => {};

		vi.stubGlobal('fetch', () => new Promise<Response>((resolve) => (answer = resolve)));
		await render(PlacePicker);

		await search().fill('Leip');
		await expect.element(page.getByText('Searching…')).toBeVisible();

		answer(Response.json({ places: [leipzig] }));
		await expect.element(page.getByRole('option', { name: 'Leipzig, Saxony, Germany' })).toBeVisible();
		await expect.element(page.getByText('Searching…')).not.toBeInTheDocument();
	});

	it('drops the results once the search is too short to ask', async () => {
		const asked = serve({ Le: [leipzig] });
		await render(PlacePicker);

		await search().fill('Le');
		await expect.element(page.getByRole('listbox')).toBeVisible();
		await search().fill('L');

		await expect.element(page.getByRole('listbox')).not.toBeInTheDocument();
		expect(asked).toEqual(['/api/places?q=Le']);
	});

	it('picks a place from the keyboard, as a combobox', async () => {
		serve({ Lis: [lisbon] });
		await render(PlacePicker);

		await search().fill('Lis');
		await expect.element(search()).toHaveAttribute('aria-expanded', 'true');
		await userEvent.keyboard('{ArrowDown}{Enter}');

		expect([posted('city'), posted('country')]).toEqual(['Lisbon', 'PT']);
		await expect.element(page.getByRole('listbox')).not.toBeInTheDocument();
		await expect.element(page.getByRole('button', { name: 'Change' })).toHaveFocus();
		await expect
			.element(page.getByRole('button', { name: 'Change' }))
			.toHaveAccessibleDescription('City Lisbon, Portugal');
	});

	it('takes the place typed by hand without the geocoder', async () => {
		await render(PlacePicker, { geocoder: false, missing: 'Pick the city from the search.' });

		await page.getByRole('textbox', { name: 'City' }).fill('Leipzig');
		await page.getByLabelText('Region / state').fill('Saxony');
		await page.getByLabelText('Country').fill('DE');

		expect([posted('city'), posted('region'), posted('country')]).toEqual(['Leipzig', 'Saxony', 'DE']);
		await expect.element(page.getByText('Pick the city from the search.')).toBeVisible();
		expect(page.getByRole('combobox').elements()).toHaveLength(0);
		expect(page.getByRole('button', { name: 'Search for the city instead' }).elements()).toHaveLength(0);
	});
});
