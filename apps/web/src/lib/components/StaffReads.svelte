<script lang="ts">
	import Handle from '#lib/components/Handle.svelte';
	import { formatDateTime } from '#lib/format.ts';
	import type { StaffRead } from '#lib/types.ts';

	/** The staff reads the audit log keeps of something private, newest first, as receipts for the people it's about. */
	let { reads, empty, class: className = '' }: { reads: StaffRead[]; /** What it says when staff read none. */ empty: string; class?: string } = $props();
</script>

<div class="flex flex-col gap-2 {className}">
	<h3 class="m-0 text-small font-semibold">Read by staff</h3>
	{#if reads.length}
		<ul class="m-0 flex list-none flex-col gap-1 p-0 text-small text-muted">
			{#each reads as read (read.at)}<li><Handle account={read.staff} /> · <time datetime={read.at}>{formatDateTime(read.at)}</time></li>{/each}
		</ul>
	{:else}
		<p class="m-0 text-small text-muted">{empty}</p>
	{/if}
</div>
