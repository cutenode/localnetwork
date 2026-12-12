<script lang="ts">
	import { Lock } from '@lucide/svelte';
	import type { EpkCard } from '#lib/epk.ts';
	import { formatDate } from '#lib/format.ts';

	/** Published press kits as cards linking to each: its title, headline, who can ask for the rest, and when it changed. */
	let { cards }: { cards: EpkCard[] } = $props();
</script>

<ul class="m-0 grid list-none gap-3 p-0 sm:grid-cols-2">
	{#each cards as card (card.uri)}
		<li>
			<a href={card.href} class="card flex h-full flex-col gap-1.5 p-4 text-fg no-underline transition-colors hover:border-line-strong">
				<span class="text-emphasis font-semibold">{card.title}</span>
				{#if card.headline}<span class="text-small text-fg-soft">{card.headline}</span>{/if}
				<span class="mt-auto inline-flex items-center gap-1.5 pt-1 text-caption text-fg-subtle"><Lock class="size-3" aria-hidden="true" />{card.access} · Updated {formatDate(card.updatedAt)}</span>
			</a>
		</li>
	{/each}
</ul>
