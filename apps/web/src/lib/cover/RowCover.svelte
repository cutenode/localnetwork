<script lang="ts">
	import Cover from './Cover.svelte';
	import { defaultCover } from './render.ts';

	/**
	 * A listed night's 1:1 generated cover, beside its row (LOC-1369, LOC-1521). `record` is its record key or its
	 * at:// URI, whose last part is that key, so it's the same cover its page opens on.
	 */
	let { record }: { record: string } = $props();

	const cover = $derived(defaultCover(record.slice(record.lastIndexOf('/') + 1)));
</script>

<div class="w-18 shrink-0 sm:w-24"><Cover {cover} kind="thumbnail" class="rounded-sm" /></div>
