<script lang="ts">
	import FormMessage from '#lib/components/FormMessage.svelte';
	import RequestTable from '#lib/components/RequestTable.svelte';
	import { accountLabel } from '#lib/format.ts';
	import SectionHeader from '@localnetwork/ui/SectionHeader.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const tabs = [
		{ value: 'pending', label: 'Pending' },
		{ value: 'changes_requested', label: 'Changes requested' },
		{ value: 'approved', label: 'Approved' },
		{ value: 'rejected', label: 'Rejected' },
		{ value: 'withdrawn', label: 'Withdrawn' },
		{ value: 'all', label: 'All' }
	] as const;

	const kinds = [
		{ value: '', label: 'Any kind' },
		{ value: 'claim', label: 'Claims' },
		{ value: 'list', label: 'Listings' }
	] as const;

	/** The queue's address with `change` over the filters shown now, leaving out the empty ones. */
	const href = (change: { status?: string; kind?: string; requester?: string }) => {
		const filters = { status: data.status, kind: data.kind, requester: data.requester?.did ?? '', ...change };

		return `?${new URLSearchParams(Object.entries(filters).filter(([, value]) => value))}`;
	};
</script>

<svelte:head><title>Review requests · Staff</title></svelte:head>

<div class="flex flex-col gap-6">
	<SectionHeader level={1} title="Review requests" lede="Claims and listings. You can't review your own." />
	{#if data.decided}<FormMessage form={{ success: `${data.decided}. Nothing else is waiting for you to review.` }} />{/if}

	<div class="flex flex-col gap-3">
		<nav aria-label="Status" class="flex flex-wrap gap-2">
			{#each tabs as tab (tab.value)}
				{@const active = data.status === tab.value}
				<a href={href({ status: tab.value })} aria-current={active ? 'page' : undefined} class="chip-toggle">
					{tab.label}{#if tab.value !== 'all'}<span class="font-mono {active ? '' : 'text-fg-subtle'}">{data.counts[tab.value]}</span>{/if}
				</a>
			{/each}
		</nav>
		<nav aria-label="Kind" class="flex flex-wrap gap-2">
			{#each kinds as kind (kind.value)}
				{@const active = data.kind === kind.value}
				<a href={href({ kind: kind.value })} aria-current={active ? 'page' : undefined} class="chip-toggle">{kind.label}</a>
			{/each}
		</nav>
		{#if data.requester}
			<nav aria-label="Requester" class="flex flex-wrap gap-2">
				<a href={href({ requester: '' })} class="chip-toggle">Anyone</a>
				<a href={href({})} aria-current="page" class="chip-toggle" title={data.requester.did}>From {accountLabel(data.requester)}</a>
			</nav>
		{/if}
	</div>

	<RequestTable requests={data.requests} />
</div>
