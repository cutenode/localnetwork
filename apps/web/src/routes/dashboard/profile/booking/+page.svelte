<script lang="ts">
	import { ArrowLeft } from '@lucide/svelte';
	import BookingDetailsPanel from '#lib/components/BookingDetailsPanel.svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
</script>

<svelte:head><title>Booking details · Local Network</title></svelte:head>

<div class="flex max-w-4xl flex-col gap-6">
	<a href="/dashboard/profile" class="menu-link inline-flex w-fit items-center gap-1.5 text-small"><ArrowLeft class="size-4" />Your profile</a>
	{#if data.panel}<BookingDetailsPanel panel={data.panel} {form} />{/if}
</div>
