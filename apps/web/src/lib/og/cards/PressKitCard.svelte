<script module lang="ts">
	import type { Box } from '../pixels.ts';
	import { CARD, ink } from '../style.ts';
	import type { PerformerCardProps } from './PerformerCard.svelte';

	/**
	 * What a press kit's card shows: its first public photo (a data URL the server made), or the performer's card, which
	 * carries the kit's card colors.
	 */
	export type PressKitCardProps = { performer: PerformerCardProps; headline: string | null; photo: string | null };

	/** How far apart the halftone screen's dots are, on a 45° grid, in points. */
	const PITCH = 10;

	/** Where the screen starts, and how tall each band of one dot size is. */
	const [SCREEN_TOP, BAND] = [160, 20];

	/**
	 * Each band's dot radius, top to bottom: from specks to dots that merge, so the photo darkens toward the words as a
	 * printed one does, in dots of the canvas's ink. Past the last band it's solid.
	 */
	const SCREEN = Array.from({ length: 20 }, (_, i) => +(0.6 + (i / 19) ** 1.3 * 4.6).toFixed(2));

	/** How much the dots grow and shrink through a loop, of their radius. */
	const BREATH = 0.12;

	/** Crop marks at the card's four corners, as a print's proof has them. */
	const MARKS = [
		[24, 24, 1, 1],
		[CARD.width - 24, 24, -1, 1],
		[24, CARD.height - 24, 1, -1],
		[CARD.width - 24, CARD.height - 24, -1, -1]
	]
		.map(([x, y, dx, dy]) => `M${x} ${y + dy * 22}v${-dy * 22}h${dx * 22}`)
		.join('');

	/**
	 * The halftone screen and crop marks over a press kit's photo, as SVG markup, its dots in `canvas`. In its loop, `t` from 0
	 * to 1, the dots breathe by BREATH, but for the bands across `clear`, which stay as they are.
	 */
	function screen(canvas: string, t: number, clear: readonly Box[] = []): string {
		const breath = BREATH * Math.sin(2 * Math.PI * t);

		const bands = SCREEN.map((r, i) => {
			const y = SCREEN_TOP + i * BAND;
			const still = clear.some((box) => box.top < y + BAND && box.top + box.height > y);
			// In tenths of a point, finer than shows: the loop then comes back through fewer screens, each drawn once.
			const radius = still ? r : +(r + Math.round(r * breath * 10) / 10).toFixed(2);

			const dots = [[0, 0], [PITCH / 2, PITCH / 2], [PITCH, 0], [0, PITCH], [PITCH, PITCH]]
				.map(([cx, cy]) => `<circle cx="${cx}" cy="${cy}" r="${radius}" fill="${canvas}"/>`)
				.join('');

			return [
				`<pattern id="dot${i}" width="${PITCH}" height="${PITCH}" patternUnits="userSpaceOnUse">${dots}</pattern>`,
				`<rect x="0" y="${y}" width="${CARD.width}" height="${BAND}" fill="url(#dot${i})"/>`
			];
		});

		return [
			`<defs>${bands.map(([pattern]) => pattern).join('')}</defs>`,
			...bands.map(([, rect]) => rect),
			`<rect x="0" y="${SCREEN_TOP + SCREEN.length * BAND}" width="${CARD.width}" height="${CARD.height}" fill="${canvas}"/>`,
			`<path d="${MARKS}" stroke="${ink.fgSoft}" stroke-width="2" fill="none"/>`
		].join('');
	}

	/** The screen in `canvas` as a whole SVG at the card's size, which a clip draws over the photo. */
	const screenSvg = (canvas: string) => (t: number, clear: readonly Box[]) =>
		`<svg xmlns="http://www.w3.org/2000/svg" width="${CARD.width}" height="${CARD.height}" viewBox="0 0 ${CARD.width} ${CARD.height}">${screen(canvas, t, clear)}</svg>`;
</script>

<script lang="ts">
	import { getContext, untrack } from 'svelte';
	import { cardLook, type Lifted, LIFT } from '../pixels.ts';
	import { titleSize } from '../fit.ts';
	import { clamp, TITLE } from '../style.ts';
	import CardFrame from './CardFrame.svelte';
	import PerformerCard from './PerformerCard.svelte';

	/**
	 * A press kit's link preview: its first public photo edge to edge, darkened from below by a halftone screen so the
	 * performer's name and the kit's headline read over it. A kit without one shows the performer's card.
	 */
	let { performer, headline, photo }: PressKitCardProps = $props();

	// What the halftone is printed in: the kit's ground when it has card colors (on `performer`).
	const canvas = $derived(cardLook(performer.colors)?.ground ?? ink.canvas);

	const WIDTH = 960;

	const size = $derived(titleSize(performer.name, { width: WIDTH, lines: 2, max: 96, min: 52 }));

	const lift = getContext<((backdrop: Lifted) => void) | undefined>(LIFT);

	// A card is drawn once, on the server, so the photo it was first given is the one it has.
	untrack(() => photo && lift?.({ picture: photo, svg: screenSvg(canvas) }));
</script>

{#if photo}
	<CardFrame>
		{#snippet background()}
			{#if !lift}
				<img src={photo} alt="" width={CARD.width} height={CARD.height} style={`position: absolute; top: 0; left: 0; width: ${CARD.width}px; height: ${CARD.height}px; object-fit: cover;`} />
				<svg width={CARD.width} height={CARD.height} viewBox={`0 0 ${CARD.width} ${CARD.height}`} style="position: absolute; top: 0; left: 0;">{@html screen(canvas, 0)}</svg>
			{/if}
		{/snippet}
		<div style={`display: flex; flex-direction: column; justify-content: flex-end; flex-grow: 1; max-width: ${WIDTH}px;`}>
			<div style={`${clamp(2)} ${TITLE} font-size: ${size}px; line-height: 1.02;`}>{performer.name}</div>
			{#if headline}<div style={`${clamp(2)} margin-top: 16px; font-size: 32px; line-height: 1.3; color: ${ink.fgSoft};`}>{headline}</div>{/if}
		</div>
	</CardFrame>
{:else}
	<PerformerCard {...performer} />
{/if}
