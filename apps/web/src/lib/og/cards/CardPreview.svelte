<script lang="ts">
	import type { Snippet } from 'svelte';
	import { CARD } from '../style.ts';

	/** A card scaled down to the width it's given, as a chat app shows a link preview. For the stories. */
	let { children }: { children: Snippet } = $props();

	let width = $state<number>(CARD.width);

	const scale = $derived(Math.min(1, width / CARD.width));
</script>

<!-- The height follows the width in CSS: set from the measured width, it could move the page's scrollbar and resize the
box again in the same frame (a ResizeObserver loop). The scale is a transform, which doesn't change the layout. -->
<div bind:clientWidth={width} style={`width: 100%; max-width: ${CARD.width}px; aspect-ratio: ${CARD.width} / ${CARD.height}; overflow: hidden; border-radius: 12px;`}>
	<div style={`width: ${CARD.width}px; transform: scale(${scale}); transform-origin: top left;`}>{@render children()}</div>
</div>
