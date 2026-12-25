<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { PageMeta } from '#lib/meta.ts';
	import type { MixReport as Report } from '#lib/mix/report.ts';
	import type { PlayerSource } from '#lib/mix/source.ts';
	import type { DjSetView, StrongRef } from '#lib/types.ts';
	import Monogram from '@localnetwork/ui/Monogram.svelte';
	import { isShareable } from '#lib/bluesky-share.page-only.ts';
	import LinkedSet from '../LinkedSet.svelte';
	import ShareOnBluesky from '../ShareOnBluesky.page-only.svelte';
	import MixReport from './MixReport.svelte';

	/**
	 * A DJ's mix with its tracklist, under a link back to their profile. `sets` holds the set the mix links, streamed.
	 * Its page's `meta` gives it Share on Bluesky beside Listen. While the DJ edits it, `editing` puts the title's field
	 * where the title was and the mix's other fields under the report's summary, in place of the linked set.
	 */
	let {
		by,
		mix,
		report,
		sets,
		source,
		meta,
		editing
	}: {
		/** Whose mix it is. */
		by: { name: string; href: string; avatarUrl: string | null };
		mix: { title: string; url: string; set?: StrongRef };
		report: Report;
		sets?: Promise<Map<string, DjSetView> | null>;
		source?: Promise<PlayerSource | null>;
		/** The page's metadata, which Share on Bluesky posts. */
		meta?: PageMeta;
		editing?: { title: Snippet; fields: Snippet };
	} = $props();
</script>

{#snippet share()}<ShareOnBluesky {meta} />{/snippet}

<div class="container-page flex flex-col gap-6 py-10 sm:py-14">
	<!-- Only a page it can share gets the actions, so a mix with nothing to play or open has no empty row. -->
	<MixReport {report} title={mix.title} titleField={editing?.title} listen={mix.url} {source} actions={isShareable(meta) ? share : undefined}>
		{#snippet details()}
			{#if editing}
				{@render editing.fields()}
			{:else if mix.set && sets}
				<LinkedSet linked={mix.set} {sets} />
			{/if}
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
