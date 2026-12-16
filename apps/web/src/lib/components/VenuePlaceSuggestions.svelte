<script lang="ts">
	import { enhance } from '$app/forms';
	import { ExternalLink } from '@lucide/svelte';
	import { osmUrl, parseOsmElement } from '#lib/osm.ts';
	import type { VenuePlaces } from '#lib/venues.ts';

	let { venues }: { venues: VenuePlaces[] } = $props();

	const where = (place: { street?: string; locality?: string; country: string }) => [place.street, place.locality, place.country].filter(Boolean).join(', ');
</script>

{#if venues.length}
	<ul class="flex flex-col gap-4">
		{#each venues as venue (venue.space)}
			<li class="card flex flex-col gap-1 p-5">
				<h2 class="text-emphasis">{venue.name}</h2>
				<p class="text-label text-muted">{where(venue)}</p>
				<ul class="mt-2 divide-y divide-line" aria-label="Places for {venue.name}">
					{#each venue.places as place (place.osm)}
						<li class="flex flex-wrap items-center justify-between gap-3 py-3">
							<div class="min-w-0">
								<p>{place.name}</p>
								<p class="text-label text-muted">
									{where(place)} · <a class="link inline-flex items-center gap-1" href={osmUrl(parseOsmElement(place.osm)!)} rel="noopener noreferrer" target="_blank">OpenStreetMap<ExternalLink class="size-3" /></a>
								</p>
							</div>
							<div class="flex gap-2">
								<form method="POST" action="?/confirm" use:enhance>
									<input type="hidden" name="space" value={venue.space} />
									<input type="hidden" name="osm" value={place.osm} />
									<button class="btn-primary btn-sm" aria-label="Confirm {place.name}, {where(place)}">Confirm</button>
								</form>
								<form method="POST" action="?/dismiss" use:enhance>
									<input type="hidden" name="space" value={venue.space} />
									<input type="hidden" name="osm" value={place.osm} />
									<button class="btn-secondary btn-sm" aria-label="Dismiss {place.name}, {where(place)}">Dismiss</button>
								</form>
							</div>
						</li>
					{/each}
				</ul>
			</li>
		{/each}
	</ul>
{:else}
	<div class="card p-5 text-small text-muted">No places to check.</div>
{/if}
