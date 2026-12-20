<script lang="ts">
	import { getContext, untrack } from 'svelte';
	import { type Box, CLEAR, type Field, LIFT, pixelPaths } from '../pixels.ts';
	import { CARD } from '../style.ts';

	/**
	 * A card's generated backdrop, edge to edge under everything (CardFrame's `background`): `paint` drawn in squares on
	 * the pixel grid, over `ground` when given, clear of the card's words (CLEAR) when render.ts gives their boxes. A
	 * clip's renderer takes it to draw itself instead (LIFT), and then nothing is drawn here.
	 */
	let { paint, ground, square, loop }: Field = $props();

	const clear = getContext<readonly Box[] | undefined>(CLEAR);

	const lift = getContext<((field: Field) => void) | undefined>(LIFT);

	// A card is drawn once, on the server, so the backdrop it was first given is the one it has.
	untrack(() => lift?.({ paint, ground, square, loop }));

	const paths = $derived(pixelPaths(paint, square, clear));
</script>

{#if !lift}
	{#if ground}<div style={`display: flex; position: absolute; top: 0; left: 0; width: ${CARD.width}px; height: ${CARD.height}px; background-color: ${ground};`}></div>{/if}
	<svg data-backdrop width={CARD.width} height={CARD.height} viewBox={`0 0 ${CARD.width} ${CARD.height}`} shape-rendering="crispEdges" style="position: absolute; top: 0; left: 0;">
		{#each paths as [fill, d] (fill)}<path {d} {fill} />{/each}
	</svg>
{/if}
