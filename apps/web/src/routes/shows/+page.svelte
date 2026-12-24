<script lang="ts">
	import { page } from '$app/state';
	import NearInput from '#lib/components/NearInput.svelte';
	import ShowList from '#lib/components/ShowList.svelte';
	import UnreadableEvents from '#lib/components/UnreadableEvents.svelte';
	import SectionHeader from '@localnetwork/ui/SectionHeader.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const place = $derived(data.place);

	const viewer = $derived(data.viewer);

	// Following near a place sorts by distance (+page.server.ts), so the nights aren't in order.
	const nearest = $derived(data.following && !!place);

	// The first tab lists every show until a city is picked, so it's only "near" once one is.
	const tabs = $derived([
		{ label: place ? `Near ${place.place}` : 'All shows', href: '/shows', following: false },
		{ label: 'Following', href: '/shows?view=following', following: true }
	]);


	const heading = $derived(
		data.following
			? `From DJs you follow${place ? `, nearest ${place.place} first` : ''}`
			: place
				? `Within ${place.radiusKm} km of ${place.place}`
				: 'Everywhere'
	);

	const empty = $derived(
		data.following
			? viewer
				? { title: 'Nothing coming up from DJs you follow', body: 'Follow DJs on their pages and their shows land here.' }
				: { title: 'See shows from DJs you follow', body: 'Sign in, then follow DJs on their pages.' }
			: place
				? { title: `Nothing on near ${place.place} yet`, body: 'Try a wider radius, or look everywhere.' }
				: { title: 'No upcoming shows yet', body: 'When DJs announce shows, they show up here.' }
	);

	const here = $derived(page.url.pathname + page.url.search);

	const later = (cursor: string) => {
		const url = new URL(page.url.href);
		url.searchParams.set('cursor', cursor);

		return url.pathname + url.search;
	};
</script>

{#snippet action()}
	{#if data.following && !viewer}
		<a class="btn-primary btn-sm" href="/login?next=/shows?view=following">Sign in</a>
	{:else if data.following}
		<a class="btn-secondary btn-sm" href="/djs">Find DJs</a>
	{:else if place}
		<a class="btn-secondary btn-sm" href="/shows?place=">Look everywhere</a>
	{/if}
{/snippet}

<div class="container-page flex flex-col gap-8 py-10 sm:gap-10 sm:py-14">
	<SectionHeader level={1} title="Upcoming shows" />

	<div class="grid items-start gap-6 lg:grid-cols-[18rem_minmax(0,1fr)] lg:gap-10">
		<!-- Folded above the shows on a phone, always open beside them on a wide screen. -->
		<details class="group card lg:sticky lg:top-below-header lg:details-content:[content-visibility:visible]">
			<summary class="flex min-h-12 cursor-pointer list-none items-center gap-2 px-5 font-semibold lg:hidden [&::-webkit-details-marker]:hidden">
				<span class="min-w-0 truncate">{place ? place.place : 'Pick a city'}</span>
				<span class="ml-auto text-small font-normal text-muted group-open:hidden">Change</span>
				<span class="ml-auto hidden text-small font-normal text-muted group-open:inline">Hide</span>
			</summary>
		<form method="GET" class="flex flex-col gap-5 border-line p-5 max-lg:border-t" data-sveltekit-reset="false">
			{#if data.following}<input type="hidden" name="view" value="following" />{/if}
			<div>
				<label class="label" for="near">City</label>
				<NearInput place={place?.place ?? ''} lat={place ? String(place.lat) : ''} lng={place ? String(place.lng) : ''} geocoder={data.geocoder} />
			</div>
			{#if !data.following}
				<div>
					<label class="label" for="radius">Within</label>
					<select id="radius" name="radius" class="input">
						{#each data.radii as km (km)}<option value={km} selected={(place?.radiusKm ?? 50) === km}>{km} km</option>{/each}
					</select>
				</div>
			{/if}
			<button class="btn-primary">{data.following ? 'Sort by distance' : 'Find shows'}</button>
			{#if place}<a class="self-start text-small text-muted no-underline hover:text-fg" href="/shows?place={data.following ? '&view=following' : ''}">Forget this city</a>{/if}
		</form>
		</details>

		<section aria-labelledby="results-title" class="flex min-w-0 flex-col gap-5">
			<nav aria-label="Which shows" class="flex flex-wrap gap-2">
				{#each tabs as tab (tab.href)}<a href={tab.href} aria-current={data.following === tab.following ? 'page' : undefined} class="chip-toggle">{tab.label}</a>{/each}
			</nav>
			<h2 id="results-title" class="text-body font-semibold">{heading}</h2>
			{#await data.shows}
				<ShowList shows={undefined} rows={3} {nearest} {empty} />
			{:then result}
				{#if result?.unreadable}<UnreadableEvents unreadable={result.unreadable} />{/if}
				<ShowList shows={result?.items ?? null} {nearest} {empty} retryHref={here} children={action} />
				{#if result?.cursor}<a class="btn-secondary self-start" href={later(result.cursor)}>Later shows</a>{/if}
			{/await}
		</section>
	</div>
</div>
