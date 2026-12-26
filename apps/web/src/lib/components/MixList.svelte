<script lang="ts">
	import { ListMusic, Play, X } from '@lucide/svelte';
	import Cover from '#lib/cover/Cover.svelte';
	import { defaultCover } from '#lib/cover/render.ts';
	import { embedUrl, mixPlatform } from '#lib/mix/links.ts';
	import type { DjSetView, Mix } from '#lib/types.ts';
	import Button from '@localnetwork/ui/Button.svelte';
	import Card from '@localnetwork/ui/Card.svelte';
	import MixEmbed from './mix/MixEmbed.page-only.svelte';
	import LinkedSet from './LinkedSet.svelte';
	import { webHref } from '#lib/web-url.ts';

	/**
	 * Each mix beside its 1:1 cover, generated from its link (a mix has no record key of its own), with Play on it.
	 * `tracklistHref` links mixes that have a tracklist to their page (by position, from 0). `sets` are the linked
	 * sets the directory has, by URI, or null when it couldn't say.
	 */
	let {
		mixes,
		tracklistHref,
		sets
	}: { mixes: Mix[]; tracklistHref?: (index: number) => string; sets?: Promise<Map<string, DjSetView> | null> } = $props();

	/** The open player, by position and link, since records written elsewhere can repeat a link. */
	let open = $state<string | null>(null);

	const length = (minutes: number) => (minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ''}`);
</script>

<ul class="flex flex-col gap-2.5">
	{#each mixes as mix, index (index)}
		{@const embed = embedUrl(mix.url)}
		{@const id = `${index} ${mix.url}`}
		{@const meta = [mixPlatform(mix.url), mix.durationMinutes && length(mix.durationMinutes), mix.year].filter(Boolean)}
		<Card as="li" padding="sm" class="flex flex-col gap-3">
			<div class="flex items-center gap-3.5">
				<!-- Play sits on the cover, so the cover costs the title no room on a phone beside Tracklist. -->
				<div class="relative w-16 shrink-0">
					<Cover cover={defaultCover(mix.url)} kind="thumbnail" class="rounded-sm" />
					{#if embed}
						<button
							type="button"
							aria-label={open === id ? `Close the player for ${mix.title}` : `Play ${mix.title}`}
							aria-expanded={open === id}
							aria-controls="mix-player-{index}"
							class="btn-play absolute inset-0 m-auto"
							onclick={() => (open = open === id ? null : id)}
						>
							<!-- A close mark, not a pause: the button opens and closes the platform's player, which plays and pauses itself. -->
							{#if open === id}<X class="size-4" />{:else}<Play class="ml-0.5 size-4 fill-current" />{/if}
						</button>
					{/if}
				</div>
				<div class="min-w-0 flex-1">
					<a class="block truncate text-emphasis text-fg no-underline hover:underline" href={webHref(mix.url)} rel="noopener noreferrer nofollow" target="_blank">{mix.title}</a>
					{#if meta.length}<p class="font-mono text-caption text-fg-subtle">{meta.join(' · ')}</p>{/if}
				</div>
				{#if mix.tracklist && tracklistHref}
					<Button variant="secondary" size="sm" href={tracklistHref(index)}><ListMusic class="size-4" />Tracklist</Button>
				{/if}
			</div>
			{#if mix.set && sets}<LinkedSet linked={mix.set} {sets} />{/if}
			{#if embed && open === id}<MixEmbed id="mix-player-{index}" src={embed} title={mix.title} />{/if}
		</Card>
	{/each}
</ul>
