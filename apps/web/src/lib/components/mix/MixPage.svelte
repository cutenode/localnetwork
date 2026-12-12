<script lang="ts">
	import type { MixReport as Report } from '#lib/mix/report.ts';
	import type { PlayerSource } from '#lib/mix/source.ts';
	import type { DjSetView, StrongRef } from '#lib/types.ts';
	import Monogram from '#lib/ui/Monogram.svelte';
	import LinkedSet from '../LinkedSet.svelte';
	import MixReport from './MixReport.svelte';

	/**
	 * A DJ's mix with its tracklist, under a link back to their profile. `sets` holds the set the mix links, streamed.
	 */
	let {
		by,
		mix,
		report,
		sets,
		source
	}: {
		/** Whose mix it is. */
		by: { name: string; href: string; avatarUrl: string | null };
		mix: { title: string; url: string; set?: StrongRef };
		report: Report;
		sets?: Promise<Map<string, DjSetView> | null>;
		source?: Promise<PlayerSource | null>;
	} = $props();
</script>

<div class="container-page flex flex-col gap-6 py-10 sm:py-14">
	<MixReport {report} title={mix.title} listen={mix.url} {source}>
		{#snippet details()}
			{#if mix.set && sets}<LinkedSet linked={mix.set} {sets} />{/if}
		{/snippet}
		{#snippet performer()}
			<a href={by.href} class="flex w-fit items-center gap-2.5 font-semibold text-fg no-underline hover:underline">
				{#if by.avatarUrl}
					<img src={by.avatarUrl} alt="" class="size-8 shrink-0 rounded-[9px] object-cover" />
				{:else}
					<Monogram name={by.name} size="sm" />
				{/if}
				{by.name}
			</a>
		{/snippet}
	</MixReport>
</div>
