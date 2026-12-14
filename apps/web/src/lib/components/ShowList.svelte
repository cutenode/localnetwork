<script lang="ts">
	import { ExternalLink, Pencil } from '@lucide/svelte';
	import type { Snippet } from 'svelte';
	import type { Listing } from '#lib/events.ts';
	import { formatDistance } from '#lib/geo.ts';
	import { EVENT_STATUS, isCancelled, showHours, venueDay } from '#lib/shows.ts';
	import type { ShowView } from '#lib/types.ts';
	import Cover from '#lib/cover/Cover.svelte';
	import { defaultCover } from '#lib/cover/render.ts';
	import { asShowDate, nightLabel } from '#lib/format.ts';
	import { webHref } from '#lib/web-url.ts';

	/**
	 * Upcoming shows and parties' events, soonest (or nearest) first, each beside its cover (LOC-1369). Soonest first,
	 * they're grouped under their nights, as the Style lab's Events screen has them; nearest first, each says its night
	 * itself, since the nights aren't in order. It has every state a listing has: `shows` undefined
	 * while they load (as `rows` placeholders), null when the directory can't answer, empty with `empty`'s title and
	 * body and `children` as its action. Each state is at least a show's height, so one show, none, or the placeholder
	 * take the same room. `performer` says whose shows these are, which leaves each show's performer off. An event links its
	 * page, party and venue, and says whether the venue has confirmed it. `editable` gives the viewer's own shows an edit
	 * link, and `edited` marks the ones another app changed since.
	 */
	let {
		shows,
		performer,
		editable,
		edited = [],
		rows = 1,
		empty,
		retryHref,
		children
	}: {
		shows: Listing[] | null | undefined;
		performer?: string;
		editable?: (show: ShowView) => string | null;
		edited?: string[];
		rows?: number;
		empty: { title: string; body?: string };
		retryHref?: string;
		children?: Snippet;
	} = $props();

	/** What a row shows, the same way for a show and an event: its performer or party, and its venue and city. */
	function rowOf(item: Listing) {
		if ('kind' in item) return { record: item, href: item.href, by: item.party, venue: item.venue, city: item.venue.locality, confirmed: item.confirmed, edit: null };

		const { record } = item;
		const by = performer === item.performer.uri ? null : { name: item.performer.name, href: item.performer.href };

		return { record, href: null, by, venue: record.venue ? { name: record.venue, href: null } : null, city: record.location.city, confirmed: null, edit: editable?.(item) ?? null };
	}

	const startOf = (item: Listing) => ('kind' in item ? item : item.record).startsAt;

	/** Its generated cover, seeded from its record key, so it's the same one its page opens on. */
	const coverOf = (item: Listing) => defaultCover(item.uri.split('/').pop() ?? item.uri);

	/** The shows under their nights, while they're soonest first; nearest first they aren't in order, so there are none. */
	const nights = $derived.by(() => {
		const list = shows ?? [];

		if (list.some((item, index) => index > 0 && startOf(item) < startOf(list[index - 1]))) return null;

		const grouped: { day: string; items: Listing[] }[] = [];

		for (const item of list) {
			const day = venueDay(startOf(item));
			const last = grouped.at(-1);

			if (last?.day === day) last.items.push(item);
			else grouped.push({ day, items: [item] });
		}

		return grouped;
	});

	const thisYear = String(new Date().getFullYear());

	/** A night's heading in parts, like 8 / Sunday / November, with its year once it's in another one. */
	function nightParts(day: string) {
		const part = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', ...options }).format(new Date(`${day}T00:00:00Z`));

		return { date: part({ day: 'numeric' }), weekday: part({ weekday: 'long' }), month: day.startsWith(thisYear) ? part({ month: 'long' }) : part({ month: 'long', year: 'numeric' }) };
	}
</script>

{#snippet note(title: string, body: string | undefined, action: Snippet | undefined)}
	<div class="card flex min-h-26 flex-wrap items-center justify-between gap-x-6 gap-y-3 p-4 sm:min-h-29 sm:px-5">
		<div class="flex flex-col gap-1">
			<p class="font-semibold">{title}</p>
			{#if body}<p class="text-small text-muted">{body}</p>{/if}
		</div>
		{#if action}{@render action()}{/if}
	</div>
{/snippet}

{#snippet retry()}<a class="btn-secondary btn-sm" href={retryHref}>Try again</a>{/snippet}

{#snippet row(item: Listing, withNight: boolean)}
	{@const { record, href, by, venue: place, city, confirmed, edit } = rowOf(item)}
	{@const cancelled = isCancelled(record)}
	<li class="flex items-start gap-3 sm:gap-4">
		<div class="w-18 shrink-0 sm:w-24"><Cover cover={coverOf(item)} kind="thumbnail" class="rounded-sm" /></div>
		<div class="flex min-w-0 flex-1 flex-col gap-1">
			<p class="flex flex-wrap items-center gap-x-2 gap-y-1">
				{#if href}<a class={['text-emphasis font-bold break-words hover:underline', cancelled && 'text-muted line-through']} {href}>{record.name}</a>{:else}<span class={['text-emphasis font-bold break-words', cancelled && 'text-muted line-through']}>{record.name}</span>{/if}
				{#if cancelled}<span class="pill bg-raised text-critical">Cancelled</span>{:else if record.status === EVENT_STATUS.rescheduled}<span class="pill bg-raised text-fg-soft">New date</span>{/if}
				{#if confirmed !== null && !cancelled}<span class={['pill', confirmed ? 'bg-raised text-good' : 'bg-well text-muted']}>{confirmed ? 'Confirmed' : 'Waiting for the venue'}</span>{/if}
			</p>
			<!-- Where and when, as the lab's event rows put them: the night (when it isn't the heading), venue, town and hours. -->
			<p class="text-body text-muted">
				{#if withNight}<time datetime={record.startsAt}>{nightLabel(asShowDate(record.startsAt))}</time>{', '}{/if}{#if place?.href}<a class="entity-link" href={place.href}>{place.name}</a>{:else if place}{place.name}{/if}{place && city ? ', ' : ''}{city}{place || city ? ', ' : ''}<span class="whitespace-nowrap">{showHours(record)}</span>{#if item.distanceKm !== undefined}{', '}<span class="whitespace-nowrap">{formatDistance(item.distanceKm)}</span>{/if}
			</p>
			{#if by}
				<p class="text-small"><a class="entity-link text-fg-soft" href={by.href}>{by.name}</a></p>
			{/if}
			{#if (record.tickets && !cancelled) || edit}
				<p class="-ml-2.5 flex flex-wrap items-center gap-1">
					{#if record.tickets && !cancelled}<a class="btn-ghost btn-sm gap-1.5 px-2.5" href={webHref(record.tickets)} rel="noopener noreferrer nofollow" target="_blank">Tickets<ExternalLink class="size-3.5" /></a>{/if}
					{#if edit}<a class="btn-ghost btn-sm gap-1.5 px-2.5" href={edit} aria-label="Edit {record.name}"><Pencil class="size-3.5" />Edit</a>{/if}
				</p>
			{/if}
			{#if edit && edited.includes(item.uri)}
				<p class="notice notice-info mt-1 text-small">Changed in another calendar app. <a class="link" href={edit}>Review it</a> to update this listing.</p>
			{/if}
		</div>
	</li>
{/snippet}

{#if shows === undefined}
	<ol aria-busy="true" aria-label="Loading shows" class="flex flex-col gap-4">
		{#each { length: rows }, row (row)}
			<li class="flex min-h-18 items-start gap-3 sm:min-h-24 sm:gap-4">
				<div class="aspect-square w-18 shrink-0 animate-pulse rounded-sm bg-well sm:w-24"></div>
				<div class="flex flex-1 flex-col gap-2 pt-1">
					<div class="h-5 w-2/3 animate-pulse rounded-md bg-raised"></div>
					<div class="h-4 w-1/2 animate-pulse rounded-md bg-raised"></div>
				</div>
			</li>
		{/each}
	</ol>
{:else if shows === null}
	{@render note('Shows are offline', "The listings aren't answering. Try again in a minute.", retryHref ? retry : undefined)}
{:else if shows.length === 0}
	{@render note(empty.title, empty.body, children)}
{:else if nights}
	<div class="flex flex-col gap-8">
		{#each nights as { day, items } (day)}
			{@const night = nightParts(day)}
			<section class="flex flex-col gap-4">
				<h3 class="flex flex-wrap items-baseline gap-x-3 border-b border-line pb-2">
					<time datetime={day} class="contents"><span class="text-[2.2rem] leading-none font-extrabold">{night.date}</span>{' '}<span class="font-title text-heading font-black [font-stretch:125%]">{night.weekday}</span>{' '}<span class="text-small text-muted">{night.month}</span></time>
				</h3>
				<ol class="flex flex-col gap-4">{#each items as item (item.uri)}{@render row(item, false)}{/each}</ol>
			</section>
		{/each}
	</div>
{:else}
	<ol class="flex flex-col gap-4">{#each shows as item (item.uri)}{@render row(item, true)}{/each}</ol>
{/if}
