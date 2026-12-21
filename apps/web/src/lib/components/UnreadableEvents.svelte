<script lang="ts">
	/** The line a list of events shows when it left out `parties`, whose spaces can't be read right now. Nothing for none. */
	let { parties }: { parties: string[] } = $props();
</script>

{#if parties.length}<p class="text-small text-muted">Events from {new Intl.ListFormat('en').format(parties)} can't be read right now. Try again in a few minutes.</p>{/if}
