<script lang="ts">
	import { Plus, UserPlus } from '@lucide/svelte';
	import { tick } from 'svelte';
	import type { LineupEntry } from '#lib/events.ts';
	import { isUnclaimedDjPath, type UnclaimedDjOption } from '#lib/unclaimed-djs.ts';
	import HandleInput from '../HandleInput.svelte';
	import RemoveRow from './RemoveRow.svelte';
	import UnclaimedDjPicker from './UnclaimedDjPicker.svelte';

	/**
	 * An event's lineup as rows of who plays and when: a profile's handle, an act's page link or an unclaimed DJ's page
	 * (`performer`), and the set's start and end on the venue's clock (`setStart`, `setEnd`), which parseEventForm reads,
	 * up to the 50 an event holds. With none saved it starts with one empty row. `error` is why a save refused someone on
	 * it. With the party's space (`party`), hosts can also add someone who isn't on Local Network, who then shows by name.
	 */
	let {
		saved = [],
		error,
		readonly = false,
		party = null
	}: { saved?: LineupEntry[]; error?: string; readonly?: boolean; party?: string | null } = $props();

	const id = $props.id();

	let root = $state<HTMLDivElement>();

	type Row = { value: string; start: string; end: string; name?: string };

	const blank = (): Row => ({ value: '', start: '', end: '' });

	const initialRows = () =>
		saved.length
			? saved.map(({ name, value, start, end }) => ({ value, start: start ?? '', end: end ?? '', ...(isUnclaimedDjPath(value) && { name }) }))
			: [blank()];

	let rows = $state<Row[]>(initialRows());

	let adding = $state(false);

	/**
	 * Puts the DJ in the first empty row, or a new one, and tells the form it changed, as typing would. A DJ who claimed
	 * theirs comes as their handle, which the row shows as typed.
	 */
	async function pick(dj: UnclaimedDjOption) {
		const row = { value: dj.path, start: '', end: '', ...(isUnclaimedDjPath(dj.path) && { name: dj.name }) };
		const empty = rows.findIndex((candidate) => !candidate.value);

		rows = empty < 0 ? [...rows, row] : rows.map((candidate, index) => (index === empty ? { ...row, start: candidate.start, end: candidate.end } : candidate));
		adding = false;
		await tick();
		root?.dispatchEvent(new Event('input', { bubbles: true }));
	}
</script>

<div class="flex flex-col gap-2" bind:this={root}>
	{#each rows as row, index (index)}
		<!-- On a phone the set times and the remove button take their own row under who's playing. -->
		<div class="flex flex-col gap-2 sm:flex-row">
			{#if row.name}
				<p class="flex min-h-11 min-w-0 flex-col justify-center rounded-lg border border-line px-3 py-1.5 sm:flex-[1_1_12rem]">
					<span class="truncate font-medium text-fg">{row.name}</span>
					<span class="text-caption text-muted">Not on Local Network yet</span>
				</p>
				<input type="hidden" name="performer" value={row.value} />
			{:else}
				<HandleInput name="performer" label="Performer" labelHidden placeholder="@handle or act link" class="sm:min-w-0 sm:flex-[1_1_12rem]" bind:value={row.value} {readonly} invalid={!!error} describedby={error ? `${id}-error` : undefined} />
			{/if}
			<div class="flex gap-2">
				<input class="input w-28 min-w-0 flex-1 sm:flex-none" type="time" name="setStart" bind:value={row.start} aria-label="Set starts" {readonly} />
				<input class="input w-28 min-w-0 flex-1 sm:flex-none" type="time" name="setEnd" bind:value={row.end} aria-label="Set ends" {readonly} />
				<RemoveRow label="Remove from lineup" onclick={() => (rows = rows.filter((_, i) => i !== index))} />
			</div>
		</div>
	{/each}
	{#if error}<p id="{id}-error" class="text-small text-critical">{error}</p>{/if}
	{#if adding && party}
		<UnclaimedDjPicker {party} onpick={pick} oncancel={() => (adding = false)} />
	{:else if rows.length < 50}
		<div class="flex flex-wrap gap-2">
			<button type="button" class="btn-ghost btn-sm" onclick={() => (rows = [...rows, blank()])}><Plus aria-hidden="true" class="size-4" />Add to lineup</button>
			{#if party && !readonly}
				<button type="button" class="btn-ghost btn-sm" onclick={() => (adding = true)}><UserPlus aria-hidden="true" class="size-4" />Add someone not on Local Network</button>
			{/if}
		</div>
	{/if}
</div>
