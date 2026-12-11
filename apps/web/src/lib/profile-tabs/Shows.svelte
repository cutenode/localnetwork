<script module lang="ts">
	import type { ProfileTab, ProfileTabData } from './types.ts';

	export const tab: ProfileTab = {
		id: 'shows',
		label: 'Shows',
		order: 15,
		has: ({ shows }) => Boolean(shows?.length)
	};
</script>

<script lang="ts">
	import ShowList from '#lib/components/ShowList.svelte';

	let { data }: { data: ProfileTabData } = $props();

	// Every show here is the page's own performer's, so the list leaves their name off each.
	const performer = $derived(data.shows?.[0]?.performer.uri);
</script>

<ShowList shows={data.shows ?? []} {performer} empty={{ title: 'No shows coming up' }} />
