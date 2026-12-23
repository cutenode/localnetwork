<script lang="ts">
	import { Plus } from '@lucide/svelte';
	import Handle from '#lib/components/Handle.svelte';
	import { type EpkDashboard, type EpkWaiting, kitLinks } from '#lib/epk.ts';
	import { accountLabel, formatDate, withDetail } from '#lib/format.ts';
	import SectionHeader from '@localnetwork/ui/SectionHeader.svelte';
	import EpkKitList from './EpkKitList.svelte';

	/**
	 * A DJ's press kits on the dashboard, for someone who manages them: who's waiting for an answer, and the press kits
	 * and drafts. Both stream in together, after the header.
	 */
	let {
		name,
		detail,
		href,
		viewerDid,
		dashboard,
		waiting
	}: {
		name: string;
		/** What tells it apart from another performer of its name the viewer manages kits for, when one exists. */
		detail?: string;
		/** The performer's page, which its press kits are under. */
		href: string;
		viewerDid: string;
		dashboard: Promise<EpkDashboard>;
		waiting: Promise<EpkWaiting[]>;
	} = $props();

	const id = $props.id();

	const links = $derived(kitLinks(href));

	// The waiting section sits above the press kits, so both show once both have settled. Otherwise it would land above
	// the list, or its placeholder, already on screen and push it down.
	const settled = $derived(Promise.allSettled([waiting, dashboard]));

	const shownWaiting = $derived(settled.then(() => waiting));

	const shownDashboard = $derived(settled.then(() => dashboard));
</script>

<section aria-labelledby="{id}-name" class="flex flex-col gap-6">
	{#snippet add()}<a class="btn-primary btn-sm" href={links.create} aria-label="New press kit for {withDetail(name, detail)}"><Plus class="size-4" />New press kit</a>{/snippet}
	<SectionHeader level={2} id="{id}-name" title={name} lede={detail} actions={add} />
	{#await shownWaiting then list}
		{#if list.length}
			<section aria-labelledby="{id}-waiting" class="flex flex-col gap-3">
				<h3 id="{id}-waiting" class="m-0 text-emphasis font-semibold">Waiting for an answer</h3>
				<ul class="m-0 flex list-none flex-col p-0">
					{#each list as request (`${request.epk.rkey} ${request.requester.did}`)}
						<li class="flex flex-wrap items-center justify-between gap-3 border-t border-line py-3 last:border-b">
							<p class="m-0 flex min-w-0 flex-col text-small">
								<span class="min-w-0 [overflow-wrap:anywhere]"><Handle account={request.requester} />{' '}<span class="text-muted">asked to see</span>{' '}{request.epk.title}</span>
								<span class="text-caption text-fg-subtle">Asked {formatDate(request.createdAt)}</span>
							</p>
							<a class="btn-secondary btn-sm" href={links.access(request.epk.rkey)} aria-label="Answer {accountLabel(request.requester)} about {request.epk.title}">Answer</a>
						</li>
					{/each}
				</ul>
			</section>
		{/if}
	{/await}
	<EpkKitList dashboard={shownDashboard} {links} {viewerDid} />
</section>
