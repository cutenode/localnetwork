<script lang="ts">
	import { djSetLabel, setPickerValue } from '#lib/format.ts';
	import type { DjSetView } from '#lib/types.ts';

	/**
	 * The set a mix links (`mixSet`, its picker `value`: see setPickerValue), picked from the account's published `sets`
	 * (null when they can't be loaded). The set it links stays a choice even while they load or can't. Without `sets`
	 * there's no picker, and the mix keeps the set it links.
	 */
	let { sets, value, id }: { sets?: Promise<DjSetView[] | null>; value: string; id: string } = $props();

	type Picker = { state: 'loading' } | { state: 'ready'; sets: DjSetView[] } | { state: 'error' };

	let picker = $state<Picker>({ state: 'loading' });

	// What's picked now, from the set it links until changed.
	let picked = $derived(value);

	$effect(() => {
		if (!sets) return;
		const pending = sets;
		let current = true;
		picker = { state: 'loading' };

		void (async () => {
			const next: Picker = await pending.then(
				(found) => (found ? { state: 'ready', sets: found } : { state: 'error' }),
				() => ({ state: 'error' })
			);

			if (current) picker = next;
		})();

		return () => (current = false);
	});

	const choices = $derived.by(() => {
		const found = picker.state === 'ready' ? picker.sets : [];
		const list = found.map((set) => ({ value: setPickerValue(set), label: djSetLabel(set) }));
		const [uri, cid] = picked.split(' ');

		if (uri && cid && !list.some((choice) => choice.value === picked)) {
			const latest = found.find((set) => set.uri === uri);
			const label = latest ? `${djSetLabel(latest)} (earlier version)` : picker.state === 'ready' ? 'Linked set (no longer published)' : 'Linked set';
			list.unshift({ value: picked, label });
		}

		return list;
	});

	const status = $derived(
		picker.state === 'loading' ? 'Loading sets…' : picker.state === 'error' ? "Couldn't load sets" : picker.sets.length === 0 ? 'No published sets yet' : null
	);
</script>

{#if sets}
	<div class="flex flex-wrap items-center gap-x-3 gap-y-1 ps-1 text-body">
		<label class="text-muted" for={id}>Set (optional):</label>
		<select {id} class="input min-w-0 grow basis-56 truncate pe-10" name="mixSet" onchange={(event) => (picked = event.currentTarget.value)}>
			<option value="" selected={!picked}>None</option>
			{#each choices as choice (choice.value)}<option value={choice.value} selected={choice.value === picked}>{choice.label}</option>{/each}
			{#if status}<option disabled>{status}</option>{/if}
		</select>
	</div>
{:else}
	<input type="hidden" name="mixSet" {value} />
{/if}
