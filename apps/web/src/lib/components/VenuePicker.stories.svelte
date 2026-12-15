<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import type { Place, PlacesResponse } from '#lib/places.ts';
	import type { AddVenueResponse, OsmPlaceOption, VenueOption, VenuesResponse } from '#lib/venues.ts';
	import { phone } from '#lib/testing/viewports.ts';
	import VenuePicker from './VenuePicker.svelte';

	const venues: VenueOption[] = [
		{ space: 'at:space/did:plc:root/computer.localnetwork.space.venue/3a', skey: '3a', name: 'Tresor', locality: 'Berlin', country: 'DE' },
		{ space: 'at:space/did:plc:root/computer.localnetwork.space.venue/3c', skey: '3c', name: 'Tresor', locality: 'Hamburg', country: 'DE' },
		{ space: 'at:space/did:plc:root/computer.localnetwork.space.venue/3b', skey: '3b', name: 'Tresor.West', locality: 'Dortmund', country: 'DE' }
	];

	const osmPlaces: OsmPlaceOption[] = [
		{ osm: 'N42', name: 'Tresor Club', street: 'Köpenicker Str. 70', locality: 'Berlin', country: 'DE' }
	];

	const places: Place[] = [{ label: 'Berlin, Germany', city: 'Berlin', country: 'DE', latE6: 52_520_000, lngE6: 13_405_000 }];

	/** The venue picker: pick a venue by name or an OpenStreetMap place near a city, or add one with its city from the city search. */
	const { Story } = defineMeta({
		title: 'Patterns/Venue picker',
		component: VenuePicker,
		// Answers /api/venues and /api/places from the lists above, so the stories never leave the page. Only "Tres" finds venues.
		beforeEach: () => {
			const real = window.fetch;
			window.fetch = async (input, init) => {
				const url = new URL(String(input), location.href);

				if (url.pathname === '/api/venues' && init?.method === 'POST')
					return Response.json({ venue: { ...venues[0], name: 'Kater Blau' } } satisfies AddVenueResponse);

				if (url.pathname === '/api/venues') {
					const found = url.searchParams.get('q') === 'Tres';

					// OpenStreetMap places come only with a city.
					return Response.json({
						venues: found ? venues : [],
						places: found && url.searchParams.has('lat') ? osmPlaces : []
					} satisfies VenuesResponse);
				}

				if (url.pathname === '/api/places') return Response.json({ places } satisfies PlacesResponse);

				return real(input, init);
			};

			return () => {
				window.fetch = real;
			};
		}
	});

	/** Types `text` into the field named `label`, then waits out the search's pause. */
	const typeInto = async (canvasElement: HTMLElement, label: string, text: string) => {
		const input = [...canvasElement.querySelectorAll<HTMLInputElement>('input')].find(
			(field) => field.labels?.[0]?.textContent?.trim() === label
		);

		if (!input) return;
		input.focus();
		input.value = text;
		input.dispatchEvent(new Event('input', { bubbles: true }));
		await new Promise((resolve) => setTimeout(resolve, 400));
	};

	const results = async ({ canvasElement }: { canvasElement: HTMLElement }) => typeInto(canvasElement, 'Venue', 'Tres');

	const nearCity = async ({ canvasElement }: { canvasElement: HTMLElement }) => {
		await typeInto(canvasElement, 'City', 'Berl');
		canvasElement.querySelector<HTMLElement>('[role=option]')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
		await typeInto(canvasElement, 'Venue', 'Tres');
	};

	const none = async ({ canvasElement }: { canvasElement: HTMLElement }) => typeInto(canvasElement, 'Venue', 'Kater Blau');

	const addForm = async ({ canvasElement }: { canvasElement: HTMLElement }) => {
		await none({ canvasElement });
		canvasElement.querySelector<HTMLButtonElement>('button.link')?.click();
		await new Promise((resolve) => setTimeout(resolve, 50));
		await typeInto(canvasElement, 'City', 'Berl');
	};
</script>

<Story name="Empty" asChild>
	<div class="max-w-md"><VenuePicker /></div>
</Story>

<Story name="Results" play={results} asChild>
	<div class="max-w-md"><VenuePicker /></div>
</Story>

<Story name="Places near a city" play={nearCity} asChild>
	<div class="max-w-md"><VenuePicker /></div>
</Story>

<Story name="No match" play={none} asChild>
	<div class="max-w-md"><VenuePicker /></div>
</Story>

<Story name="Add form" play={addForm} asChild>
	<div class="max-w-md"><VenuePicker /></div>
</Story>

<Story name="Picked" asChild>
	<div class="max-w-md"><VenuePicker value={venues[0]} /></div>
</Story>

<Story name="Results on a phone" play={results} globals={phone} asChild>
	<div><VenuePicker /></div>
</Story>

<Story name="Add form on a phone" play={addForm} globals={phone} asChild>
	<div><VenuePicker /></div>
</Story>
