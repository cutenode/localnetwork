<script lang="ts">
	import { drawnLight } from '@localnetwork/ui/color-scheme.ts';
	import { embedFrame } from '#lib/mix/links.ts';

	/** A platform's player for a mix, from `embedUrl`. `element` is the iframe, for its widget API (`#lib/mix/widgets.ts`). */
	let { id, src, title, element = $bindable() }: { id: string; src: string; title: string; element?: HTMLIFrameElement } = $props();

	// Read once, as the player opens: switching the colour mode later leaves an open player as it was.
	const theme = typeof document !== 'undefined' && drawnLight() ? 'light' : 'dark';

	const frame = $derived(embedFrame(src, theme));
</script>

<!-- The border is the wrapper's, so the player gets its whole height: Mixcloud's drops its progress bar when it's any shorter. -->
<div class="overflow-hidden rounded-lg border border-line bg-well">
	<iframe bind:this={element} {id} {title} src={frame.src} height={frame.height} class="block w-full" loading="lazy" allow="autoplay; encrypted-media" referrerpolicy="strict-origin-when-cross-origin"></iframe>
</div>
