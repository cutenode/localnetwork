<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { ClassValue } from 'svelte/elements';
	import Mark from './Mark.svelte';
	import { markColors, type MarkBars, type MarkColors, type Site } from './site.ts';

	/**
	 * The foot of every page, the full width of the window like the header. On a desktop the header already carries the
	 * logo, so `children`, the site's own links, sit on the right; a phone's footer starts with the site's `name` and
	 * mark (`bars` and `colors`), linking home. Given `sites`, a row under them names every site in localnetwork.
	 */
	let {
		name,
		bars,
		colors,
		sites,
		class: extra,
		children
	}: { name: string; bars?: MarkBars; colors?: MarkColors; sites?: Site[]; class?: ClassValue; children: Snippet } = $props();
</script>

<footer class={['border-t border-line print:hidden', extra]}>
	<a href="/" class="mx-4 mt-6 flex w-fit items-center gap-2 title-face text-small leading-none text-fg no-underline sm:mx-7 lg:hidden">
		<Mark {bars} {colors} class="h-4" />
		{name}
	</a>
	<div class="flex flex-wrap items-center gap-x-5.5 gap-y-1 px-4 py-4 text-small font-semibold sm:px-7 lg:justify-end lg:py-6">
		{@render children()}
	</div>
	{#if sites}
		<nav aria-label="Every localnetwork site" class="flex flex-wrap items-center gap-x-5.5 gap-y-1 border-t border-line px-4 py-4 text-small sm:px-7 lg:justify-end">
			{#each sites as site (site.url)}
				<a href={site.url} aria-current={site.name === name ? 'true' : undefined} class="menu-link inline-flex min-h-9 items-center gap-2"><Mark bars={site.bars} colors={markColors(site, sites)} class="h-3.5" />{site.name}</a>
			{/each}
		</nav>
	{/if}
</footer>
