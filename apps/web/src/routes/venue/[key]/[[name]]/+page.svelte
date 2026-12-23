<script lang="ts">
	import { Map as MapIcon, MapPin } from '@lucide/svelte';
	import DatasetCredit from '#lib/components/DatasetCredit.svelte';
	import ShareOnBluesky from '#lib/components/ShareOnBluesky.page-only.svelte';
	import UnreadableEvents from '#lib/components/UnreadableEvents.svelte';
	import { leftOut } from '#lib/events.ts';
	import Cover from '#lib/cover/Cover.svelte';
	import RowCover from '#lib/cover/RowCover.svelte';
	import { defaultCover } from '#lib/cover/render.ts';
	import { asShowDate, nightLabel } from '#lib/format.ts';
	import { EVENT_STATUS, showHours } from '#lib/shows.ts';
	import { addressLabel } from '#lib/venues.ts';
	import type { PageProps } from './$types';

	let { data, params }: PageProps = $props();

	const venue = $derived(data.venue);

	const address = $derived(addressLabel(venue.address));

	const map = $derived(venue.geo && `https://www.openstreetmap.org/?mlat=${venue.geo.latitude}&mlon=${venue.geo.longitude}#map=17/${venue.geo.latitude}/${venue.geo.longitude}`);
</script>

<div class="border-b border-line">
	<div class="container-page flex flex-col gap-5 py-10 sm:flex-row sm:items-end sm:py-14">
		<!-- A venue has no picture of its own, so its 1:1 cover stands in, as tall as the name and address beside it. -->
		<div class="w-20 shrink-0 sm:w-28"><Cover cover={defaultCover(params.key)} kind="thumbnail" class="rounded-md" /></div>
		<div class="flex min-w-0 flex-1 flex-col gap-2">
			<h1 class="text-title">{venue.name}</h1>
			<p class="flex flex-wrap items-center gap-x-4 gap-y-1 text-small text-muted">
				<span class="inline-flex items-center gap-1.5"><MapPin aria-hidden="true" class="size-4" />{address}</span>
				{#if map}<a class="link inline-flex items-center gap-1.5" href={map} rel="noopener noreferrer" target="_blank"><MapIcon aria-hidden="true" class="size-4" />Map</a>{/if}
			</p>
			{#if data.credits.length}
				<!-- One line, so the separators sit right after each credit. -->
				<p class="text-small text-muted">Place data: {#each data.credits as dataset, index (dataset)}{#if index}{'; '}{/if}<DatasetCredit {dataset} />{/each}</p>
			{/if}
		</div>
		<ShareOnBluesky meta={data.meta} class="self-start sm:self-auto" />
	</div>
</div>

<div class="container-page flex flex-wrap gap-x-10 gap-y-8 py-10">
	<section aria-labelledby="events" class="flex min-w-0 flex-[999_1_34rem] flex-col gap-3">
		<h2 id="events" class="section-title">Upcoming events</h2>
		<UnreadableEvents unreadable={data.unreadable} />
		{#if data.events.length}
			<ul class="flex flex-col gap-2.5">
				{#each data.events as event (event.uri)}
					{@const isCancelled = event.status === EVENT_STATUS.cancelled}
					<li class="card flex items-start gap-3 p-4 sm:gap-4">
						<RowCover record={event.uri} />
						<div class="flex min-w-0 flex-1 flex-col gap-1">
							<p class="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
								<a class={['entity-link text-emphasis break-words', isCancelled && 'text-muted line-through']} href={event.href}>{event.name}</a>
								{#if isCancelled}
									<span class="pill bg-raised text-critical">Cancelled</span>
								{:else}
									{#if event.status === EVENT_STATUS.rescheduled}<span class="pill bg-raised text-fg-soft">New date</span>{/if}
									<span class={['pill', event.confirmed ? 'bg-raised text-good' : 'bg-well text-muted']}>{event.confirmed ? 'Confirmed' : 'Waiting for the venue'}</span>
								{/if}
							</p>
							<p class="flex flex-wrap gap-x-1.5 text-small text-muted">
								<span>{nightLabel(asShowDate(event.startsAt))}</span><span class="font-mono">{showHours(event)}</span>
								<span aria-hidden="true">·</span><a class="entity-link text-fg-soft" href={event.party.href}>{event.party.name}</a>
							</p>
						</div>
					</li>
				{/each}
			</ul>
		{:else if !leftOut(data.unreadable)}
			<p class="card p-5 text-small text-muted">No upcoming events here yet.</p>
		{/if}
	</section>
	{#if data.dashboard.length}
		<aside class="flex min-w-0 flex-[1_1_18rem] flex-col gap-6">
			<section aria-labelledby="dashboard" class="card flex flex-col gap-3 p-5">
				<h2 id="dashboard" class="section-title">Dashboard</h2>
				<ul class="flex flex-col gap-2 text-small">
					{#each data.dashboard as link (link.href)}<li><a class="link" href={link.href}>{link.label}</a></li>{/each}
				</ul>
			</section>
		</aside>
	{/if}
</div>
