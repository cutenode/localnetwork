<script lang="ts">
	import EmptyState from '#lib/components/EmptyState.svelte';
	import FormMessage from '#lib/components/FormMessage.svelte';
	import TeamPressKits from '#lib/components/epk/TeamPressKits.svelte';
	import SectionHeader from '#lib/ui/SectionHeader.svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
</script>

<svelte:head><title>Press kits · Local Network</title></svelte:head>

<div class="flex max-w-208 flex-col gap-10">
	<SectionHeader level={1} title="Press kits" lede="One for each kind of booking. Everyone who manages them edits through a draft." />
	{#if data.deleted}<p role="status" class="notice notice-ok m-0">Press kit deleted.</p>{/if}
	<FormMessage {form} />
	{#each data.teams as team (team.uri)}
		<TeamPressKits {...team} viewerDid={data.viewerDid} retentionDays={data.retentionDays} />
	{:else}
		<EmptyState title="No press kits to manage" body="Turn on the DJ section of your profile to make one." />
	{/each}
</div>
