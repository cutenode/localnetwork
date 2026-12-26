<script lang="ts">
	import type { ClassValue } from 'svelte/elements';
	import { modes, type MarkBars, type MarkColors } from './site.ts';

	/**
	 * A localnetwork mark: five waveform bars at `bars`' heights out of 20. Given a site's `colors` (site.ts's
	 * markColors), each bar takes its color in the current mode; without them it's the website's logo today, in the band
	 * colors, until the website draws its own site's mark (LOC-1708). It scales with its height.
	 */
	let { bars = [8, 18, 12, 20, 10], colors, class: extra = 'h-5' }: { bars?: MarkBars; colors?: MarkColors; class?: ClassValue } = $props();

	const fills = ['fill-band-low', 'fill-band-low', 'fill-band-mid', 'fill-band-high', 'fill-band-low'] as const;
</script>

{#snippet bar(height: number, i: number, fill: string | undefined, className: string | undefined)}
	<rect x={i * 5} y={(20 - height) / 2} width="3" {height} rx="1" {fill} class={className} />
{/snippet}

<svg viewBox="0 0 23 20" aria-hidden="true" class={['w-auto shrink-0', extra]}>
	{#if colors}
		<!-- One drawing per mode, and theme.css's --mark-<mode> shows only the current mode's. -->
		{#each modes as mode (mode)}
			<g data-mode={mode} style:display="var(--mark-{mode})">{#each bars as height, i (i)}{@render bar(height, i, colors[mode][i], undefined)}{/each}</g>
		{/each}
	{:else}
		{#each bars as height, i (i)}{@render bar(height, i, undefined, fills[i])}{/each}
	{/if}
</svg>
