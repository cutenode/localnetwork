<script lang="ts">
	import { getContext } from 'svelte';
	import { type Box, CLEAR, type Paint, pixelPaths } from '../pixels.ts';
	import { CARD } from '../style.ts';

	/**
	 * A card's generated backdrop, edge to edge under everything (CardFrame's `background`): `paint` drawn in squares on
	 * the pixel grid, over `ground` when given, clear of the card's words (CLEAR) when render.ts gives their boxes.
	 */
	let { paint, ground, square }: { paint: Paint; ground?: string; square?: number } = $props();

	const clear = getContext<readonly Box[] | undefined>(CLEAR);

	const paths = $derived(pixelPaths(paint, square, clear));
</script>

{#if ground}<div style={`display: flex; position: absolute; top: 0; left: 0; width: ${CARD.width}px; height: ${CARD.height}px; background-color: ${ground};`}></div>{/if}
<svg data-backdrop width={CARD.width} height={CARD.height} viewBox={`0 0 ${CARD.width} ${CARD.height}`} shape-rendering="crispEdges" style="position: absolute; top: 0; left: 0;">
	{#each paths as [fill, d] (fill)}<path {d} {fill} />{/each}
</svg>
