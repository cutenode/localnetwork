<script lang="ts">
	import { Plus, X } from '@lucide/svelte';
	import Field from '@localnetwork/ui/Field.svelte';
	import { tick } from 'svelte';
	import { Combobox } from '#lib/combobox.page-only.svelte.ts';
	import { FAMILY_OF, findGenres, normalizeGenre, relatedGenres } from '#lib/taxonomy/genres.ts';
	import ComboboxOptions from './ComboboxOptions.svelte';

	/**
	 * Genres as tags in one field, posted as `name` joined with commas. Suggestions come from the taxonomy, each with its
	 * family, and the last one adds what was typed as the performer's own. Under the field, genres from the picked
	 * ones' families and the families near them add with one click. Before the page hydrates it's a plain text input
	 * taking the same comma-joined list.
	 */
	let {
		label,
		name = 'genres',
		value = $bindable(''),
		max = 12,
		id = 'genres',
		placeholder = 'Add a genre'
	}: { label: string; name?: string; value?: string; max?: number; id?: string; placeholder?: string } = $props();

	/** A suggestion: a known genre with its family's name, or, with no family, what was typed. */
	type Choice = { genre: string; family?: string };

	/** Lexicons cap a genre at 48 UTF-8 bytes, and the server drops longer ones. */
	const MAX_BYTES = 48;

	const TOO_LONG = 'That genre is too long. Try a shorter name.';

	const utf8 = new TextEncoder();

	const tags = $derived([...new Set(value.split(',').map((item) => normalizeGenre(item)).filter(Boolean))]);

	const full = $derived(tags.length >= max);

	const hint = $derived(full ? `${max} of ${max}. Remove one to add another.` : `${tags.length} of ${max}. Pick a suggestion or add your own.`);

	const related = $derived(full ? [] : relatedGenres(tags));

	const listId = $derived(`${id}-options`);

	let draft = $state('');

	let error = $state('');

	/** What the status line last said, for screen readers. */
	let said = $state('');

	/** The remove button that takes Tab, so the tags are one stop on the way to the text box; the last by default. */
	let rover = $state(Infinity);

	let enhanced = $state(false);

	let input = $state<HTMLInputElement>();

	let picked = $state<HTMLUListElement>();

	let suggested = $state<HTMLDivElement>();

	$effect(() => {
		enhanced = true;
	});

	function choices(query: string): Choice[] {
		if (full) return [];

		const typed = normalizeGenre(query);
		const known: Choice[] = findGenres(query, tags).map(({ genre, family }) => ({ genre, family: family.label }));

		return FAMILY_OF.has(typed) || tags.includes(typed) ? known : [...known, { genre: typed }];
	}

	const genres = new Combobox<Choice>(choices, (choice) => add(choice.genre), 0, 1);

	function add(raw: string) {
		const genre = normalizeGenre(raw);

		if (!genre) return;

		if (tags.includes(genre)) {
			said = `${genre} is already picked.`;
		} else if (full) {
			said = hint;
		} else if (utf8.encode(genre).length > MAX_BYTES) {
			error = TOO_LONG;
			said = TOO_LONG;
		} else {
			value = [...tags, genre].join(', ');
			draft = '';
			said = `Added ${genre}. ${tags.length} of ${max}.`;
		}
	}

	async function remove(index: number) {
		const genre = tags[index];

		value = tags.filter((_, i) => i !== index).join(', ');
		said = `Removed ${genre}. ${tags.length} of ${max}.`;
		await tick();
		focusIn(picked, Math.min(index, tags.length - 1));
	}

	/** Moves focus to the `index`th button in `group`, or to the text box when there isn't one. */
	function focusIn(group: HTMLElement | undefined, index: number) {
		(group?.querySelectorAll('button')[index] ?? input)?.focus();
	}

	async function addRelated(genre: string, index: number) {
		add(genre);
		await tick();
		focusIn(suggested, index);
	}

	function oninput() {
		error = '';

		// A pasted list: each complete genre becomes a tag and the rest stays to type on.
		const cut = draft.lastIndexOf(',');

		if (cut >= 0) {
			const rest = draft.slice(cut + 1);

			for (const part of draft.slice(0, cut).split(',')) add(part);
			draft = rest;
		}

		genres.search(draft);
		genres.active = genres.open ? 0 : -1;
	}

	function onkeydown(event: KeyboardEvent) {
		const picking = genres.open && genres.active >= 0;

		if (event.key === ',' || (event.key === 'Enter' && !picking && draft.trim())) {
			event.preventDefault();

			if (picking) genres.choose(genres.items[genres.active]);
			else add(draft);
		} else if (event.key === 'Backspace' && !draft && tags.length) {
			event.preventDefault();
			focusIn(picked, tags.length - 1);
		} else {
			genres.onkeydown(event);
		}
	}

	function onchipkeydown(event: KeyboardEvent, index: number) {
		if (event.key === 'ArrowLeft') focusIn(picked, Math.max(index - 1, 0));
		else if (event.key === 'ArrowRight') focusIn(picked, index + 1);
		else if (event.key === 'Backspace' || event.key === 'Delete') void remove(index);
		else return;

		event.preventDefault();
	}
</script>

<div>
	<Field {id} {label} {hint} {error}>
		{#snippet children({ describedby, invalid })}
			{#if enhanced}
				<div class="relative">
					<div class="input flex h-auto flex-wrap items-center gap-2 py-1 pr-1.5 pl-1 focus-within:border-accent has-aria-invalid:border-critical">
						{#if tags.length}
							<ul bind:this={picked} class="contents" aria-label="Picked genres">
								{#each tags as tag, i (tag)}
									<li class="chip h-7.5 gap-0 py-0 pr-0 pl-2.5">
										<span>{tag}</span>
										<!-- 44 px to tap, drawn as a 20 px circle inside the chip. -->
										<button
											type="button"
											class="group -my-[7px] -mr-2 -ml-2 grid size-11 shrink-0 cursor-pointer place-items-center text-fg-subtle hover:text-fg focus-visible:outline-none"
											aria-label={`Remove ${tag}`}
											tabindex={i === Math.min(rover, tags.length - 1) ? 0 : -1}
											onfocus={() => (rover = i)}
											onclick={() => remove(i)}
											onkeydown={(event) => onchipkeydown(event, i)}
										>
											<span class="grid size-5 place-items-center rounded-full group-hover:bg-raised group-focus-visible:outline-2 group-focus-visible:outline-accent"><X class="size-3.5" aria-hidden="true" /></span>
										</button>
									</li>
								{/each}
							</ul>
						{/if}
						<input
							bind:this={input}
							{id}
							class="h-7.5 min-w-8 flex-[1_1_auto] border-0 field-sizing-content bg-transparent px-2 py-0 text-body text-fg placeholder:text-fg-subtle focus:ring-0 focus:outline-none"
							role="combobox"
							aria-autocomplete="list"
							aria-expanded={genres.open}
							aria-controls={listId}
							aria-activedescendant={genres.open && genres.active >= 0 ? `${listId}-${genres.active}` : undefined}
							aria-describedby={describedby}
							aria-invalid={invalid}
							bind:value={draft}
							{oninput}
							{onkeydown}
							onblur={genres.close}
							placeholder={tags.length ? '' : placeholder}
							autocomplete="off"
						/>
					</div>
					<ComboboxOptions
						combobox={genres}
						id={listId}
						label="Suggested genres"
						noun="genre"
						text={(choice) => (choice.family ? choice.genre : `Add “${choice.genre}” as your own`)}
						detail={(choice) => choice.family ?? ''}
						key={(choice) => choice.genre}
					/>
				</div>
			{:else}
				<input {id} class="input" {name} bind:value {placeholder} aria-describedby={describedby} />
			{/if}
		{/snippet}
	</Field>
	{#if enhanced}
		<input type="hidden" {name} value={tags.join(', ')} />
		{#if related.length}
			<div class="mt-3" role="group" aria-labelledby={`${id}-related`}>
				<p id={`${id}-related`} class="text-label text-fg-subtle">Goes with your picks</p>
				<div bind:this={suggested} class="mt-1.5 flex flex-wrap gap-2">
					{#each related as genre, i (genre)}
						<button type="button" class="chip-toggle gap-1" aria-label={`Add ${genre}`} onclick={() => addRelated(genre, i)}><Plus class="size-3.5" aria-hidden="true" />{genre}</button>
					{/each}
				</div>
			</div>
		{/if}
		<p class="sr-only" role="status">{said}</p>
	{/if}
</div>
