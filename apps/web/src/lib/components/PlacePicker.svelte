<script lang="ts">
	import { MapPin, Trash } from '@lucide/svelte';
	import { onMount, tick } from 'svelte';
	import { placeLine, type Place } from '#lib/places.ts';
	import type { ProfileFormValues } from '#lib/types.ts';
	import CitySearch from './CitySearch.svelte';

	/**
	 * One place, posted as `city`, `region` and `country` (and the picked city's `latE6`/`lngE6`). With the geocoder, a
	 * place shows on one line with Change, and choosing one is a city search; the boxes to type it in come only when
	 * asked for, for a city the search doesn't find. Without the geocoder, or before scripts run, it's those boxes.
	 * `missing` says why a place with no point from the search is worse, under whatever shows it.
	 */
	let {
		values = {},
		geocoder = true,
		required = true,
		label = 'City',
		needsPoint = false,
		missing = 'Pick a city from the search to enable distance search.'
	}: {
		values?: Pick<ProfileFormValues, 'city' | 'region' | 'country' | 'latE6' | 'lngE6'>;
		geocoder?: boolean;
		required?: boolean;
		/** What the place is, like "City" or "Based in". */
		label?: string;
		/** A place with no point from the search is refused, so it can only be picked, not typed in. */
		needsPoint?: boolean;
		/** What the hint says while the place has no point from the search. */
		missing?: string;
	} = $props();

	let city = $derived(values.city ?? '');

	let region = $derived(values.region ?? '');

	let country = $derived(values.country ?? '');

	let latE6 = $derived(String(values.latE6 ?? ''));

	let lngE6 = $derived(String(values.lngE6 ?? ''));

	let scripted = $state(false);

	/** Asked to type it in by hand. */
	let typing = $state(false);

	/** Asked to pick another place while one is set. */
	let changing = $state(false);

	let search = $state<HTMLInputElement>();

	let changeButton = $state<HTMLButtonElement>();

	let root = $state<HTMLDivElement>();

	onMount(() => (scripted = true));

	const byHand = $derived(!geocoder || !scripted || typing);

	const located = $derived(!!latE6 && !!lngE6);

	/** Edit mode counts changes from the form's `input`, which setting a value from here doesn't raise. */
	async function changed() {
		await tick();
		root?.closest('form')?.dispatchEvent(new Event('input', { bubbles: true }));
	}

	// Coordinates belong to the picked place, so typing a different one drops them.
	function edited() {
		latE6 = '';
		lngE6 = '';
	}

	function choose(place: Place) {
		city = place.city;
		region = place.region ?? '';
		country = place.country;
		latE6 = String(place.latE6);
		lngE6 = String(place.lngE6);
		changing = false;
		void changed();
		void focusChange();
	}

	async function clear() {
		city = region = country = '';
		edited();
		void changed();
		await tick();
		search?.focus();
	}

	// Picking or keeping a place swaps the focused search for its line, so focus goes to the line's Change.
	async function focusChange() {
		await tick();
		changeButton?.focus();
	}

	function keep() {
		changing = false;
		void focusChange();
	}

	async function change() {
		changing = true;
		await tick();
		search?.focus();
	}

	async function typeIn() {
		typing = true;
		changing = false;
		await tick();
		root?.querySelector<HTMLInputElement>('input[name=city]')?.focus();
	}

	async function searchInstead() {
		typing = false;
		changing = !!city;
		await tick();
		search?.focus();
	}
</script>

<div bind:this={root} class="flex flex-col gap-3">
	{#if byHand}
		<div>
			<label class="label" for="city">{label}</label>
			<input id="city" class="input" name="city" bind:value={city} oninput={edited} {required} maxlength="100" />
		</div>
		<div class="grid grid-cols-[minmax(0,1fr)_6rem] gap-3">
			<div>
				<label class="label" for="region">Region / state</label>
				<input id="region" class="input" name="region" bind:value={region} oninput={edited} maxlength="100" />
			</div>
			<div>
				<label class="label" for="country">Country</label>
				<input id="country" class="input uppercase" name="country" bind:value={country} oninput={edited} {required} aria-describedby="country-hint" minlength="2" maxlength="2" />
			</div>
		</div>
		<p id="country-hint" class="hint">Country is its two-letter code, like US or DE.</p>
		{#if geocoder && scripted}<button type="button" class="btn-ghost btn-sm self-start" onclick={searchInstead}>Search for the city instead</button>{/if}
		{#if !located}<p class="hint">{missing}</p>{/if}
	{:else}
		<!-- What's posted, kept in step when a restored draft writes them (writeFields raises `input`). -->
		<input type="hidden" name="city" value={city} oninput={(event) => (city = event.currentTarget.value)} />
		<input type="hidden" name="region" value={region} oninput={(event) => (region = event.currentTarget.value)} />
		<input type="hidden" name="country" value={country} oninput={(event) => (country = event.currentTarget.value)} />
		{#if city && !changing}
			<div>
				<p class="label" id="place-label">{label}</p>
				<div class="flex items-center gap-2" role="group" aria-labelledby="place-label">
					<MapPin aria-hidden="true" class="size-4 shrink-0 text-fg-subtle" />
					<span id="place-line" class="min-w-0 flex-1 text-fg">{placeLine({ city, region, country })}</span>
					{#if !required}<button type="button" class="btn-icon shrink-0" aria-label="Remove {city}" onclick={clear}><Trash class="size-4" /></button>{/if}
				</div>
			</div>
			{#if !located}<p class="hint">{missing} Change opens the search.</p>{/if}
			<!-- `city` as its id too, so a refused place lands here, where the line is. -->
			<button bind:this={changeButton} id="city" type="button" class="btn-ghost btn-sm self-start" aria-describedby="place-label place-line" onclick={change}>Change</button>
		{:else}
			<!-- `city` as its id, so a refused place lands on the search. -->
			<CitySearch id="city" {label} required={required && !city} unpicked={needsPoint ? 'Pick a city from the list.' : undefined} onpick={choose} bind:input={search} />
			<div class="flex flex-wrap gap-2">
				{#if changing}<button type="button" class="btn-ghost btn-sm" onclick={keep}>Keep {city}</button>{/if}
				{#if !needsPoint}<button type="button" class="btn-ghost btn-sm" onclick={typeIn}>Type it in yourself</button>{/if}
			</div>
		{/if}
	{/if}
	<input type="hidden" name="latE6" value={latE6} />
	<input type="hidden" name="lngE6" value={lngE6} />
</div>
