<script lang="ts">
	import { MapPin } from '@lucide/svelte';
	import { onMount, tick } from 'svelte';
	import CitySearch from '#lib/components/CitySearch.svelte';
	import { placeLine, type Place } from '#lib/places.ts';
	import type { CityFormRow, ProfileFormValues } from '#lib/types.ts';
	import RemoveRow from './RemoveRow.svelte';

	/**
	 * Where a promoter books (`section.defs#promoter`): up to 12 cities, each posted as `bookCity`, `bookRegion` and
	 * `bookCountry`. With the geocoder, a city is picked from the search and shows on one line, and the boxes to type
	 * one in are a row of their own, for a city the search doesn't find. Without it, or before scripts run, every row is
	 * those boxes.
	 */
	let { values = {}, geocoder = true }: { values?: ProfileFormValues; geocoder?: boolean } = $props();

	const MAX = 12;

	type Row = CityFormRow & { key: number; typed: boolean };

	// Rows have stable keys, so removing one leaves the others' inputs with their own rows.
	let nextKey = 0;

	const row = (city: CityFormRow, typed: boolean): Row => ({ ...city, key: nextKey++, typed });

	let scripted = $state(false);

	// The rows start from the saved cities and are the form's own from then on.
	const savedRows = () => (values.cities ?? []).map((city) => row(city, true));

	let rows = $state<Row[]>(savedRows());

	let root = $state<HTMLDivElement>();

	onMount(() => {
		scripted = true;

		// The saved cities show on one line once the search can replace them; a row someone left empty goes.
		if (geocoder) rows = rows.filter((city) => city.city || city.country).map((city) => ({ ...city, typed: false }));
	});

	// Without scripts nothing adds a row, so one empty row follows the saved cities, up to the cap. The server skips it
	// when it's left empty.
	const blank = $derived(!scripted && rows.length < MAX);

	/** Edit mode counts changes from the form's `input`, which adding a row from here doesn't raise. */
	async function changed() {
		await tick();
		root?.closest('form')?.dispatchEvent(new Event('input', { bubbles: true }));
	}

	function pick(place: Place) {
		const same = (city: CityFormRow) => city.city.toLowerCase() === place.city.toLowerCase() && city.country === place.country;

		if (!rows.some(same)) rows.push(row({ city: place.city, region: place.region ?? '', country: place.country }, false));
		void changed();

		// The twelfth city takes the search away with focus in it.
		if (rows.length >= MAX) void focusLater(() => [...(root?.querySelectorAll<HTMLElement>('li button') ?? [])].at(-1));
	}

	async function focusLater(target: () => HTMLElement | null | undefined) {
		await tick();
		target()?.focus();
	}

	const drop = (key: number) => (rows = rows.filter((other) => other.key !== key));

	// A removed row takes its focused Remove with it, so focus goes on to adding a city.
	function removeRow(key: number) {
		drop(key);
		void focusLater(() => root?.querySelector<HTMLElement>('#book-search, [data-add-city]'));
	}

	// What a restored draft, an undone discard or a conflict writes into a picked row's hidden inputs shows on its line,
	// and a row it empties goes.
	function written(city: Row, field: 'city' | 'region' | 'country', value: string) {
		city[field] = value;

		if (!city.city && !city.country) drop(city.key);
	}

	async function typeIn() {
		rows.push(row({ city: '', region: '', country: '' }, true));
		await tick();
		[...(root?.querySelectorAll<HTMLInputElement>('input[name=bookCity]:not([type=hidden])') ?? [])].at(-1)?.focus();
	}
</script>

{#snippet typedRow(city: CityFormRow, remove?: () => void)}
	<div class="flex flex-col gap-2">
		<div class="flex gap-2">
			<input class="input min-w-0 flex-1" name="bookCity" bind:value={city.city} maxlength="100" placeholder="City" aria-label="City you book in" />
			{#if remove}<RemoveRow label="Remove city" onclick={remove} />{/if}
		</div>
		<div class="grid grid-cols-[minmax(0,1fr)_6rem] gap-2">
			<input class="input" name="bookRegion" bind:value={city.region} maxlength="100" placeholder="Region (optional)" aria-label="Region" />
			<input class="input uppercase" name="bookCountry" bind:value={city.country} minlength="2" maxlength="2" placeholder="Country" aria-label="Country code" aria-describedby="book-country-hint" />
		</div>
	</div>
{/snippet}

<div bind:this={root} class="flex flex-col gap-3 border-t border-line pt-4">
	<h3 id="book-cities" class="label m-0">Cities you book in</h3>
	{#if rows.length}
		<ul class="m-0 flex list-none flex-col gap-2 p-0" aria-labelledby="book-cities">
			{#each rows as city (city.key)}
				{@const remove = () => removeRow(city.key)}
				<li>
					{#if city.typed || !geocoder}
						{@render typedRow(city, remove)}
					{:else}
						<input type="hidden" name="bookCity" value={city.city} oninput={(event) => written(city, 'city', event.currentTarget.value)} />
						<input type="hidden" name="bookRegion" value={city.region} oninput={(event) => written(city, 'region', event.currentTarget.value)} />
						<input type="hidden" name="bookCountry" value={city.country} oninput={(event) => written(city, 'country', event.currentTarget.value)} />
						<div class="flex items-center gap-2">
							<MapPin aria-hidden="true" class="size-4 shrink-0 text-fg-subtle" />
							<span class="min-w-0 flex-1 text-fg">{placeLine(city)}</span>
							<RemoveRow label="Remove {city.city}" onclick={remove} />
						</div>
					{/if}
				</li>
			{/each}
		</ul>
	{/if}
	{#if blank}{@render typedRow({ city: '', region: '', country: '' })}{/if}
	{#if blank || rows.some((city) => city.typed || !geocoder)}<p id="book-country-hint" class="hint">Country is its two-letter code, like US or DE.</p>{/if}
	{#if scripted && rows.length < MAX}
		{#if geocoder}<CitySearch id="book-search" label="Add a city you book in" hideLabel placeholder="Add a city…" onpick={pick} />{/if}
		<button type="button" class="btn-ghost btn-sm self-start" data-add-city onclick={typeIn}>{geocoder ? 'Type one in yourself' : 'Add city'}</button>
	{/if}
</div>
