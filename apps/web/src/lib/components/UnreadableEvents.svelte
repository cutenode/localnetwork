<script lang="ts">
	import { type UnreadableParties, leftOut } from '#lib/events.ts';
	import { pluralize } from '#lib/format.ts';

	/** The line a list of events shows when it left out `unreadable` parties, whose spaces can't be read right now. Nothing for none. */
	let { unreadable }: { unreadable: UnreadableParties } = $props();

	const { names, others } = $derived(unreadable);

	const more = $derived(names.length ? pluralize(others, 'more party', 'more parties') : pluralize(others, 'party', 'parties'));
</script>

{#if leftOut(unreadable)}<p class="text-small text-muted">Events from {new Intl.ListFormat('en').format(others ? [...names, more] : names)} can't be read right now. Try again in a few minutes.</p>{/if}
