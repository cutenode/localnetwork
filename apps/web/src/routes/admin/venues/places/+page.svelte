<script lang="ts">
	import { enhance } from '$app/forms';
	import { Search } from '@lucide/svelte';
	import FormMessage from '#lib/components/FormMessage.svelte';
	import VenuePlaceSuggestions from '#lib/components/VenuePlaceSuggestions.svelte';
	import SectionHeader from '@localnetwork/ui/SectionHeader.svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
</script>

<svelte:head><title>Venue places · Local Network</title></svelte:head>

<div class="flex flex-col gap-6">
	<SectionHeader level={1} title="Venue places" lede="OpenStreetMap places that may be venues added without one. Confirming one sets the venue's name, address and location from OpenStreetMap.">
		{#snippet actions()}
			<form method="POST" action="?/find" use:enhance><button class="btn-secondary w-full"><Search class="size-4" />Find places</button></form>
		{/snippet}
	</SectionHeader>
	<FormMessage {form} />
	<VenuePlaceSuggestions venues={data.venues} />
</div>
