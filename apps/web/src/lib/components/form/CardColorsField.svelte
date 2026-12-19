<script lang="ts">
	import { type Snippet, untrack } from 'svelte';
	import CardPreview from '#lib/og/cards/CardPreview.svelte';
	import { cardLook, lookOf } from '#lib/og/pixels.ts';
	import type { CardColors } from '#lib/types.ts';

	/**
	 * The colors of a record's link-preview card: the ones its name gives, or a background and an accent its owner picks,
	 * with the card drawn live below. Posts `{prefix}Colors` ('own' or empty), `{prefix}Background` and `{prefix}Accent`
	 * for parseCardColors, once per row in a list of them. `name` is what the card is named, whose colors the pickers
	 * start from; `id` tells rows apart.
	 */
	let {
		name,
		saved,
		preview,
		prefix = 'card',
		id = prefix
	}: {
		name: string;
		saved?: CardColors | null;
		preview: Snippet<[CardColors | null]>;
		prefix?: string;
		id?: string;
	} = $props();

	// The pickers start from the name's own colors.
	const start = $derived(lookOf(name));

	// Starts from what was saved, then belongs to the owner, like any input.
	let own = $state(untrack(() => (saved ? 'own' : '')));

	let picked = $state<Partial<CardColors>>(untrack(() => ({ ...saved })));

	const colors = $derived(own ? { background: picked.background ?? start.ground, accent: picked.accent ?? start.colors[0] } : null);

	const adjusted = $derived(cardLook(colors)?.adjusted ?? false);

	// Without scripts the pickers always show and count only with "Pick my own". The preview waits for the browser, which
	// some cards need to draw, like an event's cover.
	let hydrated = $state(false);

	$effect(() => {
		hydrated = true;
	});
</script>

<div class="flex flex-col gap-3">
	<div class="flex flex-wrap items-end gap-4">
		<div>
			<label class="label" for="{id}-colors">Card colors</label>
			<select id="{id}-colors" class="input" name="{prefix}Colors" bind:value={own}>
				<option value="">From its name</option>
				<option value="own">Pick my own</option>
			</select>
		</div>
		<div class="flex gap-4" hidden={hydrated && !own}>
			<div>
				<label class="label" for="{id}-background">Background</label>
				<input id="{id}-background" type="color" class="h-10 w-16" name="{prefix}Background" value={colors?.background ?? start.ground} oninput={(event) => (picked.background = event.currentTarget.value)} />
			</div>
			<div>
				<label class="label" for="{id}-accent">Accent</label>
				<input id="{id}-accent" type="color" class="h-10 w-16" name="{prefix}Accent" value={colors?.accent ?? start.colors[0]} oninput={(event) => (picked.accent = event.currentTarget.value)} />
			</div>
		</div>
	</div>
	{#if adjusted}<p class="hint">Adjusted so the card's text stays readable.</p>{/if}
	{#if hydrated}<div class="max-w-md"><CardPreview>{@render preview(colors)}</CardPreview></div>{/if}
</div>
