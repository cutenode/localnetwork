<script lang="ts">
	import type { ClassValue } from 'svelte/elements';
	import type { MarkBars } from './site.ts';
	import network from './sites/localnetwork.ts';

	/**
	 * A localnetwork mark: five waveform bars in the band colors, at `bars`' heights out of 20. Each site's mark is its
	 * own heights (sites/), and the default is localnetwork's. It scales with its height.
	 */
	let { bars = network.bars, class: extra = 'h-5' }: { bars?: MarkBars; class?: ClassValue } = $props();

	const fills = ['fill-band-low', 'fill-band-low', 'fill-band-mid', 'fill-band-high', 'fill-band-low'] as const;
</script>

<svg viewBox="0 0 23 20" aria-hidden="true" class={['w-auto shrink-0', extra]}>
	{#each bars as height, i (i)}<rect x={i * 5} y={(20 - height) / 2} width="3" {height} rx="1" class={fills[i]} />{/each}
</svg>
