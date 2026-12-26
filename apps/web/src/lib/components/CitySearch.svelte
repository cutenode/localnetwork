<script lang="ts">
	import { Search } from '@lucide/svelte';
	import { Combobox } from '#lib/combobox.page-only.svelte.ts';
	import { placeKey, placeText, searchPlaces, type Place } from '#lib/places.ts';
	import ComboboxOptions from './ComboboxOptions.svelte';

	/**
	 * A city search, as a combobox: `/api/places` suggests cities as someone types, and the one they pick goes to
	 * `onpick`, which empties the box for the next. It posts nothing itself, so text left in it without a pick holds the
	 * form back instead of saving nothing. With `hideLabel`, `label` is for screen readers only, for when a heading above
	 * already says what the search is for.
	 */
	let {
		id,
		label,
		hideLabel = false,
		placeholder = 'Start typing a city…',
		required = false,
		unpicked = 'Pick a city from the list, or type it in yourself.',
		onpick,
		input = $bindable()
	}: {
		id: string;
		label: string;
		hideLabel?: boolean;
		placeholder?: string;
		required?: boolean;
		/** What the browser says about text left in the box without a pick. */
		unpicked?: string;
		onpick: (place: Place) => void;
		input?: HTMLInputElement;
	} = $props();

	let query = $state('');

	const places = new Combobox<Place>(
		(search) => searchPlaces(search),
		(place) => {
			query = '';
			onpick(place);
		},
		250
	);
</script>

<div class="relative">
	<label class={hideLabel ? 'sr-only' : 'label'} for={id}>{label}</label>
	<div class="relative">
		<Search aria-hidden="true" class="pointer-events-none absolute top-1/2 start-3 size-4 -translate-y-1/2 text-fg-subtle" />
		<input
			bind:this={input}
			{id}
			class="input ps-9"
			role="combobox"
			aria-autocomplete="list"
			aria-expanded={places.open}
			aria-controls="{id}-places"
			aria-activedescendant={places.open && places.active >= 0 ? `${id}-places-${places.active}` : undefined}
			bind:value={query}
			oninput={() => places.search(query)}
			onkeydown={places.onkeydown}
			onblur={places.close}
			{placeholder}
			{required}
			autocomplete="off"
			{@attach (box) => box.setCustomValidity(query.trim() ? unpicked : '')}
		/>
		<ComboboxOptions combobox={places} label="Places" noun="place" text={placeText} key={placeKey} id="{id}-places" />
	</div>
	{#if places.searching && !places.open}<p class="hint">Searching…</p>{/if}
</div>
