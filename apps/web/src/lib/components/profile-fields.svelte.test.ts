import { tick } from 'svelte';
import { page } from 'vitest/browser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { posted, renderInForm } from '#lib/testing/forms.ts';
import type { Place } from '#lib/places.ts';
import { serveSearch } from '#lib/testing/search.ts';
import type { DjSetView } from '#lib/types.ts';
import PerformerFields from './form/PerformerFields.svelte';
import { writeFields } from './edit/fields.ts';
import PromoterFields from './form/PromoterFields.svelte';

const SET_URI = 'at://did:plc:neon/computer.localnetwork.dj.set/3kset';

const closing: DjSetView = { uri: SET_URI, cid: 'bafyclosing', title: 'Closing', date: '2026-09-01', trackCount: 24 };

const tidalHours = { title: 'Tidal Hours', url: 'https://mixes.test/tidal' };

const picker = () => page.getByRole('combobox', { name: 'Set (optional):' });

const options = () =>
	[...document.querySelectorAll<HTMLOptionElement>('select[name=mixSet] option')].map((option) => option.text);

describe('PerformerFields', () => {
	it('starts with one empty fee and one empty mix', async () => {
		await renderInForm(PerformerFields, {});

		expect(page.getByRole('textbox', { name: 'What this fee covers' }).elements()).toHaveLength(1);
		expect(page.getByRole('textbox', { name: 'Mix title' }).elements()).toHaveLength(1);
		await expect.element(page.getByLabelText('Tracklist for this mix')).toBeInTheDocument();
		await expect.element(picker()).not.toBeInTheDocument();
	});

	it('posts what was entered', async () => {
		const { form } = await renderInForm(PerformerFields, {});

		await page.getByLabelText('Tagline').fill('Hypnotic, rolling techno');
		await page.getByLabelText('Will travel up to (km)').fill('300');
		await page.getByLabelText('Travel notes').fill('Needs a hotel');
		await page.getByText('Peak time').click();
		await page.getByText('Vinyl').click();
		await page.getByLabelText('Shortest set (min)').fill('60');
		await page.getByLabelText('Longest set (min)').fill('240');
		await page.getByLabelText('Smallest room').fill('100');
		await page.getByLabelText('Biggest room').fill('800');
		await page.getByLabelText('Playing since').fill('2016');
		await page.getByRole('combobox', { name: 'Fee tier' }).selectOptions('Emerging');
		await page.getByRole('textbox', { name: 'What this fee covers' }).fill('Club nights');
		await page.getByRole('textbox', { name: 'Mix title' }).fill('Tidal Hours');
		await page.getByRole('textbox', { name: 'Mix URL' }).fill('https://mixes.test/tidal');
		await page.getByLabelText('Highlights').fill('Resident at Distillery');
		await page.getByLabelText('Looking for').fill('Warm-up slots');

		expect(
			posted(
				form,
				'tagline',
				'travelRadiusKm',
				'international',
				'travelNotes',
				'setTypes',
				'formats',
				'setMin',
				'setMax',
				'capacityMin',
				'capacityMax',
				'activeSince',
				'feeTier',
				'feeLabel',
				'feeCurrency',
				'feeMin',
				'feeMax',
				'mixTitle',
				'mixUrl',
				'highlights',
				'lookingFor'
			)
		).toEqual({
			tagline: ['Hypnotic, rolling techno'],
			travelRadiusKm: ['300'],
			international: [],
			travelNotes: ['Needs a hotel'],
			setTypes: ['peak'],
			formats: ['vinyl'],
			setMin: ['60'],
			setMax: ['240'],
			capacityMin: ['100'],
			capacityMax: ['800'],
			activeSince: ['2016'],
			feeTier: ['emerging'],
			feeLabel: ['Club nights'],
			// Amounts are private, so the public fields have none.
			feeCurrency: [],
			feeMin: [],
			feeMax: [],
			mixTitle: ['Tidal Hours'],
			mixUrl: ['https://mixes.test/tidal'],
			highlights: ['Resident at Distillery'],
			lookingFor: ['Warm-up slots']
		});
	});

	it('turns off the distance, and posts none, while open to international bookings', async () => {
		const { form } = await renderInForm(PerformerFields, { values: { travelRadiusKm: 300 } });
		const distance = page.getByLabelText('Will travel up to (km)');
		const international = page.getByRole('checkbox', { name: 'Open to international bookings' });

		await international.click();

		await expect.element(distance).toBeDisabled();
		expect(posted(form, 'travelRadiusKm', 'international')).toEqual({ travelRadiusKm: [], international: ['on'] });

		await international.click();

		await expect.element(distance).toBeEnabled();
		await expect.element(distance).toHaveValue(300);
	});

	it('keeps each fee with its own tier as fees come and go', async () => {
		const { form } = await renderInForm(PerformerFields, {
			values: { fees: [{ label: 'Club nights', tier: 'emerging', currency: '', minAmount: '', maxAmount: '' }] }
		});

		await page.getByRole('button', { name: 'Add fee' }).click();
		await page.getByRole('textbox', { name: 'What this fee covers' }).last().fill('Festivals');
		await page.getByRole('combobox', { name: 'Fee tier' }).last().selectOptions('Headliner');
		await page.getByRole('button', { name: 'Remove fee' }).first().click();

		expect(posted(form, 'feeLabel', 'feeTier')).toEqual({ feeLabel: ['Festivals'], feeTier: ['headliner'] });
	});

	it('adds mixes up to twelve, and drops one', async () => {
		const blanks = Array.from({ length: 9 }, () => ({ title: '', url: '' }));
		const { form } = await renderInForm(PerformerFields, { values: { mixes: [tidalHours, ...blanks] } });

		for (let rows = 10; rows < 12; rows++) await page.getByRole('button', { name: 'Add mix' }).click();
		await expect.element(page.getByRole('button', { name: 'Add mix' })).not.toBeInTheDocument();
		await page.getByRole('button', { name: 'Remove mix' }).first().click();

		expect(posted(form, 'mixTitle').mixTitle).toEqual(Array(11).fill(''));
		await expect.element(page.getByRole('button', { name: 'Add mix' })).toBeVisible();
	});

	it('keeps an attached tracklist until it is removed', async () => {
		const tracklist = {
			$type: 'blob' as const,
			ref: { $link: 'bafytracks' },
			mimeType: 'application/json',
			size: 2048
		};

		const { form } = await renderInForm(PerformerFields, { values: { mixes: [{ ...tidalHours, tracklist }] } });

		await expect.element(page.getByText('Tracklist attached')).toBeVisible();
		expect(posted(form, 'mixTracklistCid')).toEqual({ mixTracklistCid: ['bafytracks'] });
		await page.getByRole('button', { name: 'Remove', exact: true }).click();

		await expect.element(page.getByText('Tracklist (optional):')).toBeVisible();
		await expect.element(page.getByLabelText('Tracklist for Tidal Hours')).toBeInTheDocument();
		expect(posted(form, 'mixTracklistCid')).toEqual({ mixTracklistCid: [''] });
	});

	it("says when the sets couldn't be asked for", async () => {
		await renderInForm(PerformerFields, {
			values: { mixes: [tidalHours] },
			sets: Promise.reject(new Error('PDS down'))
		});

		await expect.element(page.getByRole('option', { name: "Couldn't load sets" })).toBeDisabled();
	});

	it('marks a linked set that is no longer published', async () => {
		const gone = { uri: `${SET_URI}gone`, cid: 'bafygone' };

		const { form } = await renderInForm(PerformerFields, {
			values: { mixes: [{ ...tidalHours, set: gone }] },
			sets: Promise.resolve([closing])
		});

		await expect.element(page.getByRole('option', { name: 'Linked set (no longer published)' })).toBeInTheDocument();
		expect(options()).toEqual(['None', 'Linked set (no longer published)', 'Closing · Sep 1, 2026']);
		expect(posted(form, 'mixSet')).toEqual({ mixSet: [`${SET_URI}gone bafygone`] });
	});

	it('shows the sets it was last given, not ones asked for before', async () => {
		let answerEarlier: (sets: DjSetView[] | null) => void = () => {};

		const earlier = new Promise<DjSetView[] | null>((resolve) => (answerEarlier = resolve));
		const { rerender } = await render(PerformerFields, { values: { mixes: [tidalHours] }, sets: earlier });

		await rerender({ values: { mixes: [tidalHours] }, sets: Promise.resolve([closing]) });
		await expect.element(page.getByRole('option', { name: 'Closing · Sep 1, 2026' })).toBeInTheDocument();
		answerEarlier(null);
		// A macrotask, so every microtask the earlier answer queued has run, then the redraw.
		await new Promise((resolve) => setTimeout(resolve));
		await tick();

		expect(options()).toEqual(['None', 'Closing · Sep 1, 2026']);
	});
});

describe('PromoterFields', () => {
	const leipzig: Place = {
		label: 'Leipzig, Saxony, Germany',
		city: 'Leipzig',
		region: 'Saxony',
		country: 'DE',
		latE6: 51_339_700,
		lngE6: 12_373_100
	};

	const search = () => page.getByRole('combobox', { name: 'Add a city you book in' });

	afterEach(() => vi.unstubAllGlobals());

	it('adds the cities picked from the search, each on one line, and posts them', async () => {
		serveSearch('places', { Leip: [leipzig] });

		const { form } = await renderInForm(PromoterFields, {
			values: { cities: [{ city: 'Berlin', region: '', country: 'DE' }] }
		});

		await expect.element(page.getByRole('listitem').filter({ hasText: 'Berlin, Germany' })).toBeVisible();
		await search().fill('Leip');
		await page.getByRole('option', { name: 'Leipzig, Saxony, Germany' }).click();
		// Picking the same city again adds nothing.
		await search().fill('Leip');
		await page.getByRole('option', { name: 'Leipzig, Saxony, Germany' }).click();

		await expect.element(page.getByRole('listitem').filter({ hasText: 'Leipzig, Germany' })).toBeVisible();
		await expect.element(search()).toHaveValue('');
		expect(posted(form, 'bookCity', 'bookRegion', 'bookCountry')).toEqual({
			bookCity: ['Berlin', 'Leipzig'],
			bookRegion: ['', 'Saxony'],
			bookCountry: ['DE', 'DE']
		});
	});

	it('types in a city the search does not find, region and all, on a phone too', async () => {
		serveSearch('places', {});
		const { form } = await renderInForm(PromoterFields, {});

		await page.getByRole('button', { name: 'Type one in yourself' }).click();
		await expect.element(page.getByRole('textbox', { name: 'City you book in' })).toHaveFocus();
		await page.getByRole('textbox', { name: 'City you book in' }).fill('Kaskinen');
		await page.getByRole('textbox', { name: 'Region' }).fill('Ostrobothnia');
		await page.getByRole('textbox', { name: 'Country code' }).fill('FI');

		await expect.element(page.getByRole('textbox', { name: 'Region' })).toBeVisible();
		await expect.element(page.getByText('Country is its two-letter code, like US or DE.')).toBeVisible();
		await expect
			.element(page.getByRole('textbox', { name: 'Country code' }))
			.toHaveAccessibleDescription('Country is its two-letter code, like US or DE.');
		expect(posted(form, 'bookCity', 'bookRegion', 'bookCountry')).toEqual({
			bookCity: ['Kaskinen'],
			bookRegion: ['Ostrobothnia'],
			bookCountry: ['FI']
		});
	});

	it('adds cities up to twelve, and drops one', async () => {
		const cities = Array.from({ length: 11 }, (_, n) => ({ city: `City ${n}`, region: '', country: 'DE' }));
		const { form } = await renderInForm(PromoterFields, { values: { cities } });

		await page.getByRole('button', { name: 'Type one in yourself' }).click();
		await expect.element(search()).not.toBeInTheDocument();
		expect(page.getByRole('button', { name: 'Type one in yourself' }).elements()).toHaveLength(0);
		await page.getByRole('button', { name: 'Remove City 0' }).click();

		expect(posted(form, 'bookCity').bookCity).toEqual([...cities.slice(1).map((city) => city.city), '']);
		await expect.element(search()).toBeVisible();
		await expect.element(search()).toHaveFocus();
	});

	it('moves focus to the last Remove once the twelfth city is picked', async () => {
		serveSearch('places', { Leip: [leipzig] });
		const cities = Array.from({ length: 11 }, (_, n) => ({ city: `City ${n}`, region: '', country: 'DE' }));
		await renderInForm(PromoterFields, { values: { cities } });

		await search().fill('Leip');
		await page.getByRole('option', { name: 'Leipzig, Saxony, Germany' }).click();

		await expect.element(page.getByRole('button', { name: 'Remove Leipzig' })).toHaveFocus();
	});

	it('shows the cities a restored draft writes into the picked rows, and drops a row it empties', async () => {
		const { form } = await renderInForm(PromoterFields, {
			values: {
				cities: [
					{ city: 'Berlin', region: '', country: 'DE' },
					{ city: 'Leipzig', region: 'Saxony', country: 'DE' }
				]
			}
		});

		await expect.element(page.getByRole('listitem').filter({ hasText: 'Leipzig, Germany' })).toBeVisible();

		writeFields(
			form,
			[
				['bookCity', 'Lisbon'],
				['bookRegion', ''],
				['bookCountry', 'PT']
			],
			true
		);

		await expect
			.poll(() =>
				page
					.getByRole('listitem')
					.elements()
					.map((item) => item.textContent?.trim())
			)
			.toEqual(['Lisbon, Portugal']);
		expect(posted(form, 'bookCity', 'bookCountry')).toEqual({ bookCity: ['Lisbon'], bookCountry: ['PT'] });
	});

	it('adds rows to type in without the geocoder', async () => {
		const { form } = await renderInForm(PromoterFields, { geocoder: false });

		await page.getByRole('button', { name: 'Add city' }).click();
		await page.getByRole('textbox', { name: 'City you book in' }).fill('Leipzig');
		await page.getByRole('textbox', { name: 'Country code' }).fill('DE');

		expect(page.getByRole('combobox').elements()).toHaveLength(0);
		expect(posted(form, 'bookCity', 'bookCountry')).toEqual({ bookCity: ['Leipzig'], bookCountry: ['DE'] });
	});
});
