import { page, userEvent } from 'vitest/browser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import type { Place } from '#lib/places.ts';
import type { AddVenueResponse, OsmPlaceOption, VenueOption } from '#lib/venues.ts';
import VenuePicker from './VenuePicker.svelte';

const tresor: VenueOption = {
	space: 'at:space/did:plc:root/computer.localnetwork.space.venue/3tresor',
	skey: '3tresor',
	name: 'Tresor',
	locality: 'Berlin',
	country: 'DE'
};

const berlin: Place = { label: 'Berlin, Germany', city: 'Berlin', country: 'DE', latE6: 52_520_000, lngE6: 13_405_000 };

/**
 * Stands in for `/api/venues` and `/api/places`: venues and places by query, and `added` for an add. Returns what was
 * asked, in order, with each add's body.
 */
function serve(options: {
	venues?: Record<string, VenueOption[]>;
	places?: Record<string, OsmPlaceOption[]>;
	added?: AddVenueResponse;
	status?: number;
}) {
	const asked: string[] = [];

	vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
		const { pathname, searchParams } = new URL(url, location.href);
		const q = searchParams.get('q') ?? '';

		if (init?.method === 'POST') {
			asked.push(`POST ${pathname} ${await new Request(url, init).text()}`);

			return Response.json(options.added, { status: options.status ?? 200 });
		}

		asked.push(url);

		return pathname === '/api/places'
			? Response.json({ places: q === 'Berl' ? [berlin] : [] })
			: Response.json({ venues: options.venues?.[q] ?? [], places: options.places?.[q] ?? [] });
	});

	return asked;
}

const search = () => page.getByRole('combobox', { name: 'Venue' });

const posted = () => document.querySelector<HTMLInputElement>('input[name=venue]')?.value;

afterEach(() => vi.unstubAllGlobals());

describe('VenuePicker', () => {
	it('picks an existing venue by name, told apart from others of that name by its city, and posts its space', async () => {
		const hamburg: VenueOption = { ...tresor, space: `${tresor.space}-hh`, skey: '3tresorhh', locality: 'Hamburg' };
		const asked = serve({ venues: { Tres: [tresor, hamburg] } });
		await render(VenuePicker);

		await search().fill('Tres');
		await expect.element(page.getByRole('option', { name: 'Tresor Hamburg, DE' })).toBeVisible();
		await page.getByRole('option', { name: 'Tresor Berlin, DE' }).click();

		expect(asked).toEqual(['/api/venues?q=Tres']);
		await expect.element(page.getByText('Tresor')).toBeVisible();
		await expect.element(page.getByText('Berlin, DE')).toBeVisible();
		expect(posted()).toBe(tresor.space);

		await page.getByRole('button', { name: 'Change venue' }).click();
		await expect.element(search()).toHaveValue('');
		expect(posted()).toBeUndefined();
	});

	it("picks a venue and a new venue's city from the keyboard", async () => {
		serve({ venues: { Tres: [tresor] } });
		await render(VenuePicker);

		await search().fill('Tres');
		await expect.element(page.getByRole('option', { name: 'Tresor Berlin, DE' })).toBeVisible();
		await userEvent.keyboard('{ArrowDown}{Enter}');
		expect(posted()).toBe(tresor.space);

		await page.getByRole('button', { name: 'Change venue' }).click();
		await page.getByRole('button', { name: 'Add a new venue' }).click();
		await page.getByRole('combobox', { name: 'City' }).fill('Berl');
		await expect.element(page.getByRole('option', { name: 'Berlin, Germany' })).toBeVisible();
		// The city field names the list of places it opens, for screen readers.
		const places = page.getByRole('listbox', { name: 'Places' }).element().id;
		await expect.element(page.getByRole('combobox', { name: 'City' })).toHaveAttribute('aria-controls', places);
		await userEvent.keyboard('{ArrowDown}{Enter}');
		await expect.element(page.getByRole('combobox', { name: 'City' })).toHaveValue('Berlin, Germany');
	});

	it('says when no venue matches, and offers to add it', async () => {
		serve({});
		await render(VenuePicker);

		await search().fill('Kater Blau');

		await expect.element(page.getByText('No venues match "Kater Blau".')).toBeVisible();
		await page.getByRole('button', { name: 'Add "Kater Blau" as a new venue' }).click();
		await expect.element(page.getByRole('textbox', { name: 'Name' })).toHaveValue('Kater Blau');
	});

	it('adds a new venue with its city from the search', async () => {
		const added: VenueOption = {
			...tresor,
			space: 'at:space/did:plc:root/computer.localnetwork.space.venue/3kater',
			skey: '3kater',
			name: 'Kater Blau'
		};

		const asked = serve({ added: { venue: added } });
		await render(VenuePicker);

		await page.getByRole('button', { name: 'Add a new venue' }).click();
		await page.getByRole('textbox', { name: 'Name' }).fill('Kater Blau');

		// Without a city from the search, it asks for one.
		await page.getByRole('button', { name: 'Add venue' }).click();
		await expect.element(page.getByRole('alert')).toHaveTextContent('Pick the city from the search');

		await page.getByRole('combobox', { name: 'City' }).fill('Berl');
		await page.getByRole('option', { name: 'Berlin, Germany' }).click();
		await page.getByRole('button', { name: 'Add venue' }).click();

		await expect.element(page.getByText('Kater Blau')).toBeVisible();
		expect(posted()).toBe(added.space);
		expect(asked.at(-1)).toBe(`POST /api/venues ${JSON.stringify({ name: 'Kater Blau', city: berlin })}`);
	});

	it('shows why an add was refused, and keeps the form', async () => {
		serve({ added: { error: 'Sign in to add a venue' }, status: 401 });
		await render(VenuePicker);

		await page.getByRole('button', { name: 'Add a new venue' }).click();
		await page.getByRole('textbox', { name: 'Name' }).fill('Kater Blau');
		await page.getByRole('combobox', { name: 'City' }).fill('Berl');
		await page.getByRole('option', { name: 'Berlin, Germany' }).click();
		await page.getByRole('button', { name: 'Add venue' }).click();

		await expect.element(page.getByRole('alert')).toHaveTextContent('Sign in to add a venue');
		expect(posted()).toBeUndefined();

		await page.getByRole('button', { name: 'Cancel' }).click();
		await expect.element(search()).toBeVisible();
	});

	it('says when an add could not reach the site', async () => {
		serve({});
		vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
			if (init?.method === 'POST') throw new TypeError('Failed to fetch');

			return Response.json({ places: [berlin] });
		});
		await render(VenuePicker);

		await page.getByRole('button', { name: 'Add a new venue' }).click();
		await page.getByRole('textbox', { name: 'Name' }).fill('Kater Blau');
		await page.getByRole('combobox', { name: 'City' }).fill('Berl');
		await page.getByRole('option', { name: 'Berlin, Germany' }).click();
		await page.getByRole('button', { name: 'Add venue' }).click();

		await expect
			.element(page.getByRole('alert'))
			.toHaveTextContent("Couldn't add the venue. Check your connection and try again.");
		await expect.element(page.getByRole('button', { name: 'Add venue' })).toBeEnabled();
	});

	it('with a city, offers OpenStreetMap places after our venues, credits OSM, and makes a picked one a venue', async () => {
		const tresorWest: OsmPlaceOption = {
			osm: 'N42',
			name: 'Tresor.West',
			street: 'Am Remydamm 1',
			locality: 'Dortmund',
			country: 'DE'
		};

		const added: VenueOption = { ...tresor, space: `${tresor.space}-w`, skey: '3tresorw', name: 'Tresor.West' };
		const asked = serve({ venues: { Tres: [tresor] }, places: { Tres: [tresorWest] }, added: { venue: added } });
		await render(VenuePicker);

		await page.getByRole('combobox', { name: 'City' }).fill('Berl');
		await page.getByRole('option', { name: 'Berlin, Germany' }).click();
		await search().fill('Tres');

		const options = page.getByRole('listbox', { name: 'Venues' }).getByRole('option');
		await expect.element(options.nth(1)).toHaveAccessibleName('Tresor.West Am Remydamm 1, Dortmund, DE');
		await expect.element(options.nth(0)).toHaveAccessibleName('Tresor Berlin, DE');
		await expect
			.element(page.getByRole('link', { name: 'OpenStreetMap contributors' }))
			.toHaveAttribute('href', 'https://www.openstreetmap.org/copyright');

		await options.nth(1).click();
		await expect.element(page.getByText('Tresor.West')).toBeVisible();
		expect(posted()).toBe(added.space);
		expect(asked.slice(1)).toEqual([
			'/api/venues?q=Tres&lat=52520000&lng=13405000',
			`POST /api/venues ${JSON.stringify({ osm: 'N42' })}`
		]);
		// Every call went to this app; none to an OpenStreetMap service.
		expect(asked.every((call) => call.startsWith('/api/') || call.startsWith('POST /api/'))).toBe(true);
	});

	it('shows why a picked place could not be added, and keeps the search', async () => {
		const place: OsmPlaceOption = { osm: 'N42', name: 'Tresor.West', country: 'DE' };
		serve({ places: { Tres: [place] }, added: { error: "That place isn't on OpenStreetMap anymore" }, status: 404 });
		await render(VenuePicker);

		await search().fill('Tres');
		await page.getByRole('option', { name: 'Tresor.West DE' }).click();

		await expect.element(page.getByRole('alert')).toHaveTextContent("That place isn't on OpenStreetMap anymore");
		expect(posted()).toBeUndefined();
		await expect.element(search()).toBeEnabled();
	});

	it('starts on the venue it was given', async () => {
		serve({});
		await render(VenuePicker, { value: tresor, name: 'where' });

		await expect.element(page.getByText('Berlin, DE')).toBeVisible();
		expect(document.querySelector<HTMLInputElement>('input[name=where]')?.value).toBe(tresor.space);
	});
});
