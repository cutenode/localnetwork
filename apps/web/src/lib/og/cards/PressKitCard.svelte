<script module lang="ts">
	import type { PerformerCardProps } from './PerformerCard.svelte';

	/**
	 * What a press kit's card shows: its first public photo (a data URL the server made), or the performer's card, which
	 * carries the kit's card colors.
	 */
	export type PressKitCardProps = { performer: PerformerCardProps; headline: string | null; photo: string | null };
</script>

<script lang="ts">
	import { titleSize } from '../fit.ts';
	import { CARD, clamp, ink, TITLE } from '../style.ts';
	import { cardLook } from '../pixels.ts';
	import CardFrame from './CardFrame.svelte';
	import PerformerCard from './PerformerCard.svelte';

	/**
	 * A press kit's link preview: its first public photo edge to edge, darkened from below so the performer's name and
	 * the kit's headline read over it. A kit without one shows the performer's card.
	 */
	let { performer, headline, photo }: PressKitCardProps = $props();

	const WIDTH = 960;

	/** How far apart the halftone screen's dots are, on a 45° grid, in points. */
	const PITCH = 10;

	/** Where the screen starts, and how tall each band of one dot size is. */
	const [SCREEN_TOP, BAND] = [160, 20];

	/**
	 * Each band's dot radius, top to bottom: from specks to dots that merge, so the photo darkens toward the words as a
	 * printed one does, in dots of the canvas's ink. Past the last band it's solid.
	 */
	const SCREEN = Array.from({ length: 20 }, (_, i) => +(0.6 + (i / 19) ** 1.3 * 4.6).toFixed(2));

	/** Crop marks at the card's four corners, as a print's proof has them. */
	const MARKS = [
		[24, 24, 1, 1],
		[CARD.width - 24, 24, -1, 1],
		[24, CARD.height - 24, 1, -1],
		[CARD.width - 24, CARD.height - 24, -1, -1]
	]
		.map(([x, y, dx, dy]) => `M${x} ${y + dy * 22}v${-dy * 22}h${dx * 22}`)
		.join('');

	// What the halftone and the words' backing are printed in: the kit's ground when it has card colors (on `performer`).
	const canvas = $derived(cardLook(performer.colors)?.ground ?? ink.canvas);

	const size = $derived(titleSize(performer.name, { width: WIDTH, lines: 2, max: 96, min: 52 }));
</script>

{#if photo}
	<CardFrame>
		{#snippet background()}
			<img src={photo} alt="" width={CARD.width} height={CARD.height} style={`position: absolute; top: 0; left: 0; width: ${CARD.width}px; height: ${CARD.height}px; object-fit: cover;`} />
			<svg width={CARD.width} height={CARD.height} viewBox={`0 0 ${CARD.width} ${CARD.height}`} style="position: absolute; top: 0; left: 0;">
				<defs>
					{#each SCREEN as r, i (i)}
						<pattern id={`dot${i}`} width={PITCH} height={PITCH} patternUnits="userSpaceOnUse"><circle cx="0" cy="0" {r} fill={canvas} /><circle cx={PITCH / 2} cy={PITCH / 2} {r} fill={canvas} /><circle cx={PITCH} cy="0" {r} fill={canvas} /><circle cx="0" cy={PITCH} {r} fill={canvas} /><circle cx={PITCH} cy={PITCH} {r} fill={canvas} /></pattern>
					{/each}
				</defs>
				{#each SCREEN as _, i (i)}<rect x="0" y={SCREEN_TOP + i * BAND} width={CARD.width} height={BAND} fill={`url(#dot${i})`} />{/each}
				<rect x="0" y={SCREEN_TOP + SCREEN.length * BAND} width={CARD.width} height={CARD.height} fill={canvas} />
				<path d={MARKS} stroke={ink.fgSoft} stroke-width="2" fill="none" />
			</svg>
		{/snippet}
		<div style={`display: flex; flex-direction: column; justify-content: flex-end; flex-grow: 1; max-width: ${WIDTH}px;`}>
			<div style={`${clamp(2)} ${TITLE} font-size: ${size}px; line-height: 1.02;`}>{performer.name}</div>
			{#if headline}<div style={`${clamp(2)} margin-top: 16px; font-size: 32px; line-height: 1.3; color: ${ink.fgSoft};`}>{headline}</div>{/if}
		</div>
	</CardFrame>
{:else}
	<PerformerCard {...performer} />
{/if}
