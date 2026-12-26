<script lang="ts">
	import mark from '#lib/assets/favicon.svg?raw';
	import { getContext, type Snippet } from 'svelte';
	import { LIFT } from '../pixels.ts';
	import { CARD, GUTTER, ink, MONO, SANS, TITLE } from '../style.ts';

	/**
	 * A card's canvas and its footer, the site's mark and name, small. `background` goes under everything, edge to
	 * edge (a press photo); the footer then sits on it. A clip's renderer, which draws the backdrop itself (LIFT), gets
	 * the canvas clear.
	 */
	let { children, background }: { children: Snippet; background?: Snippet } = $props();

	const markSrc = `data:image/svg+xml;base64,${btoa(mark)}`;

	const canvas = getContext(LIFT) ? '' : ` background-color: ${ink.canvas};`;
</script>

<!-- No `overflow: hidden`: the card's edges cut it off anyway (the SVG's, or CardPreview's in a browser). Satori turns it
into a clip and a mask on everything inside, which resvg draws as card-sized layers, and a card over a photo took 700
ms to draw at 2400 px with it and 400 ms without. The padding is inside the card's size, as the site's own styles have it
in a browser: Satori takes CSS's default, which puts it outside and the right gutter past the card's edge. -->
<div style={`display: flex; flex-direction: column; position: relative; box-sizing: border-box; width: ${CARD.width}px; height: ${CARD.height}px; padding: 64px ${GUTTER}px 44px;${canvas} color: ${ink.fg}; font-family: ${SANS};`}>
	{#if background}{@render background()}{/if}
	<!-- Positioned, so a browser paints them over the background as Satori does, in the order they're written. -->
	<div style="display: flex; flex-direction: column; flex-grow: 1; min-height: 0; position: relative;">{@render children()}</div>
	<div style="display: flex; align-items: center; justify-content: space-between; margin-top: 32px; position: relative;">
		<div style="display: flex; align-items: center;">
			<img src={markSrc} alt="" width="40" height="40" style="width: 40px; height: 40px; border-radius: 8px;" />
			<span style={`margin-left: 14px; ${TITLE} font-size: 24px;`}>Local Network</span>
		</div>
		<span style={`font-family: ${MONO}; font-size: 22px; color: ${ink.fgMuted};`}>localnetwork.computer</span>
	</div>
</div>
