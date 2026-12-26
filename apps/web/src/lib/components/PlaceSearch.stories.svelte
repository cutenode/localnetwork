<script module lang="ts">
	import { defineMeta } from '@storybook/sveltekit';
	import { expect, userEvent, within } from 'storybook/test';
	import type { Place, PlacesResponse } from '#lib/places.ts';
	import { phone } from '#lib/testing/viewports.ts';
	import CitySearch from './CitySearch.svelte';
	import PromoterFields from './form/PromoterFields.svelte';
	import NearInput from './NearInput.svelte';
	import PlacePicker from './PlacePicker.svelte';

	const places: Place[] = [
		{ label: 'Berlin, Germany', city: 'Berlin', country: 'DE', latE6: 52_520_000, lngE6: 13_405_000 },
		{ label: 'Berlin, New Hampshire, United States', city: 'Berlin', region: 'New Hampshire', country: 'US', latE6: 44_468_700, lngE6: -71_185_000 },
		{ label: 'Berlingen, Thurgau, Switzerland', city: 'Berlingen', region: 'Thurgau', country: 'CH', latE6: 47_671_000, lngE6: 8_960_000 }
	];

	/** The place search on its own: the directory's Near field and the profile forms' city picker, as a combobox. */
	const { Story } = defineMeta({
		title: 'Patterns/Place search',
		// Answers /api/places from the list above, so the stories never leave the page.
		beforeEach: () => {
			const real = window.fetch;
			window.fetch = async (input, init) =>
				String(input).startsWith('/api/places') ? Response.json({ places } satisfies PlacesResponse) : real(input, init);

			return () => {
				window.fetch = real;
			};
		}
	});

	/**
	 * Types "Berl" into the first combobox and moves to the second place, the way someone picking with the keyboard
	 * would. The suggestions hang below the search, so the story keeps room for them, and this checks they end inside
	 * it, where its screenshot shows them all.
	 */
	const typeAndPick = async ({ canvasElement }: { canvasElement: HTMLElement }) => {
		const input = canvasElement.querySelector<HTMLInputElement>('input[role="combobox"]');

		if (!input) return;
		input.focus();
		input.value = 'Berl';
		input.dispatchEvent(new Event('input', { bubbles: true }));
		await new Promise((resolve) => setTimeout(resolve, 400));
		input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
		input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
		const suggestions = await within(canvasElement).findByRole('listbox');
		await expect(suggestions.getBoundingClientRect().bottom).toBeLessThanOrEqual(canvasElement.getBoundingClientRect().bottom);
	};
</script>

<Story name="Near, suggestions" play={typeAndPick} asChild>
	<div class="min-h-52 max-w-md"><label class="label" for="near">Near</label><NearInput /></div>
</Story>

<Story name="Near, suggestions on a phone" play={typeAndPick} globals={phone} asChild>
	<div class="min-h-52"><label class="label" for="near">Near</label><NearInput /></div>
</Story>

<Story name="City picker, suggestions" play={typeAndPick} asChild>
	<div class="min-h-52 max-w-2xl"><PlacePicker /></div>
</Story>

<Story name="City picker, a city picked" asChild>
	<div class="max-w-sm"><PlacePicker values={{ city: 'Shanghai', region: 'Shanghai Municipality', country: 'CN', latE6: 31_222_220, lngE6: 121_458_060 }} required={false} label="Based in" /></div>
</Story>

<Story
	name="City picker, changing the city"
	asChild
	play={async ({ canvasElement }) => {
		const canvas = within(canvasElement);
		await userEvent.click(canvas.getByRole('button', { name: 'Change' }));
		await expect(canvas.getByRole('combobox', { name: 'Based in' })).toHaveFocus();
		await expect(canvas.getByRole('button', { name: 'Keep Shanghai' })).toBeVisible();
	}}
>
	<div class="max-w-sm"><PlacePicker values={{ city: 'Shanghai', region: 'Shanghai Municipality', country: 'CN', latE6: 31_222_220, lngE6: 121_458_060 }} required={false} label="Based in" /></div>
</Story>

<Story name="City picker, a city picked on a phone" globals={phone} asChild>
	<div><PlacePicker values={{ city: 'Shanghai', region: 'Shanghai Municipality', country: 'CN' }} required={false} label="Based in" /></div>
</Story>

<Story name="City search, suggestions" play={typeAndPick} asChild>
	<div class="min-h-52 max-w-sm"><CitySearch id="cities" label="Add a city" onpick={() => {}} /></div>
</Story>

<Story name="Cities a promoter books in" asChild>
	<div class="max-w-sm"><PromoterFields values={{ cities: [{ city: 'Berlin', region: 'State of Berlin', country: 'DE' }, { city: 'Leipzig', region: 'Saxony', country: 'DE' }] }} /></div>
</Story>
