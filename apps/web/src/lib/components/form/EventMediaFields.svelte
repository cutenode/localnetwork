<script lang="ts">
	import { ImagePlus } from '@lucide/svelte';
	import { type EventPicture, MEDIA_MAX } from '#lib/events.ts';
	import RemoveRow from './RemoveRow.svelte';

	/**
	 * An event's pictures as rows: each with its image, its role, and its alt text or a mark that it's decorative. A saved
	 * one is sent back by its CID, a new one as its file, which shows at once. With none saved it starts with one empty
	 * row, up to the MEDIA_MAX an event holds. `error` is why a save refused one of them. The server checks each file
	 * (parseEventMedia).
	 */
	let { saved = [], error, readonly = false }: { saved?: EventPicture[]; error?: string; readonly?: boolean } = $props();

	const id = $props.id();

	const ROLES = [
		{ value: 'flyer', label: 'Flyer, shown whole' },
		{ value: 'header', label: 'Header, for 3:2 cards' },
		{ value: 'thumbnail', label: 'Thumbnail, square' }
	];

	/** A row's own key, so removing one never hands its file input to the row after it. */
	type Row = { key: number; cid: string; src: string | null; role: string; alt: string; decorative: boolean };

	let next = 0;

	const blank = (): Row => ({ key: next++, cid: '', src: null, role: 'flyer', alt: '', decorative: false });

	const initialRows = () =>
		saved.length ? saved.map(({ cid, src, role, alt }) => ({ key: next++, cid, src, role, alt, decorative: !alt })) : [blank()];

	let rows = $state<Row[]>(initialRows());

	function preview(row: Row, event: Event & { currentTarget: HTMLInputElement }) {
		const file = event.currentTarget.files?.[0];

		if (row.src) URL.revokeObjectURL(row.src);
		row.src = file ? URL.createObjectURL(file) : null;
	}
</script>

<div class="flex flex-col gap-4">
	{#each rows as row, index (row.key)}
		<div class="flex flex-col gap-3 sm:flex-row">
			<div class="grid size-24 shrink-0 place-items-center overflow-hidden rounded-sm border border-dashed border-line-strong bg-well">
				{#if row.src}<img src={row.src} alt="" class="size-full object-contain" />{:else}<ImagePlus aria-hidden="true" class="size-5 text-muted" />{/if}
			</div>
			<div class="flex min-w-0 flex-1 flex-col gap-2">
				<input type="hidden" name="mediaCid" value={row.cid} />
				{#if row.cid}
					<input type="hidden" name="mediaFile" value="" />
				{:else}
					<input type="file" name="mediaFile" accept="image/png,image/jpeg,image/webp,image/gif" class="input" aria-label="Image" disabled={readonly} onchange={(event) => preview(row, event)} />
				{/if}
				<div class="flex flex-col gap-2 sm:flex-row">
					<select name="mediaRole" class="input sm:w-auto" aria-label="Shown as" bind:value={row.role} disabled={readonly}>
						{#each ROLES as option (option.value)}<option value={option.value}>{option.label}</option>{/each}
					</select>
					<input name="mediaAlt" class="input min-w-0 flex-1" maxlength="2000" placeholder="What it shows" aria-label="Alt text" aria-invalid={error ? 'true' : undefined} aria-describedby={error ? `${id}-error` : undefined} bind:value={row.alt} readonly={readonly || row.decorative} />
				</div>
				<div class="flex items-center justify-between gap-2">
					<label class="flex items-center gap-1.5 text-label text-muted"><input type="checkbox" class="checkbox" name="mediaDecorative" value={index} bind:checked={row.decorative} disabled={readonly} /> Decorative, no alt text</label>
					<RemoveRow label="Remove image" onclick={() => (rows = rows.filter((other) => other !== row))} />
				</div>
			</div>
		</div>
	{/each}
	{#if error}<p id="{id}-error" class="text-small text-critical">{error}</p>{/if}
	{#if rows.length < MEDIA_MAX}
		<div><button type="button" class="btn-ghost btn-sm" onclick={() => (rows = [...rows, blank()])}><ImagePlus aria-hidden="true" class="size-4" />Add image</button></div>
	{/if}
	<p class="m-0 hint">PNG, JPEG, WebP or GIF, up to 10 MB each.</p>
</div>
