<script module lang="ts">
	/**
	 * Section colours, all borrowed from DJ data rather than the site's accent: waveform bands, a
	 * phrase and a track colour. Each reads at 4.5:1 or better on bg, sunken and card in Dark and on
	 * bg, card and well in Light (contrast.test.ts). Not for the Dark well or the Light sunken and
	 * raised surfaces until those pass (LOC-1296).
	 */
	export const tones = {
		low: 'text-band-low',
		mid: 'text-band-mid',
		high: 'text-band-high',
		chorus: 'text-phrase-chorus',
		aqua: 'text-track-aqua',
		link: 'text-accent',
		muted: 'text-fg-subtle'
	} as const;

	export type Tone = keyof typeof tones;
</script>

<script lang="ts">
	import type { Snippet } from 'svelte';

	let { tone = 'muted', children }: { tone?: Tone; children: Snippet } = $props();
</script>

<p class="eyebrow {tones[tone]}">{@render children()}</p>
