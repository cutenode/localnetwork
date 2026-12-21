<script module lang="ts">
	import type { CardColors } from '#lib/types.ts';
	import { maze } from '../motifs/maze.ts';
	import { type Backdrop, COLS, lookOf, type Paint, ramp, ROWS } from '../pixels.ts';
	import { clamp, HEADING, ink, TITLE } from '../style.ts';

	/**
	 * What a venue's or a party's card shows: its picture (a data URL the server made: a venue's generated cover, a
	 * party's own picture, or null for its monogram), its name, what it is, where, and its next few nights, each already
	 * written out with its name and where it is or who puts it on.
	 */
	export type SpaceCardProps = {
		name: string;
		kind: string;
		place: string;
		picture: string | null;
		nights: { night: string; name: string; with: string | null }[];
		/** Its owner's card colors, or null for the ones its name gives (lookOf). */
		colors?: CardColors | null;
	};

	/** How many points square the picture is drawn, which is smaller to make room for nights. */
	export const pictureSize = (nights: number) => (nights ? 216 : 360);

	/** The space between the picture and the words, in points. */
	const GAP = 56;

	/**
	 * Each part's style, built once from the theme's values, since none of it changes with the props. Written into the
	 * markup, each value would be checked for null on every draw.
	 */
	const styles = {
		words: `display: flex; flex-direction: column; flex-grow: 1; flex-shrink: 1; min-width: 0; margin-left: ${GAP}px;`,
		kind: `display: flex; font-size: 30px; color: ${ink.fgMuted};`,
		name: `${clamp(2)} margin-top: 12px; ${TITLE}`,
		place: `${clamp(2)} margin-top: 16px; font-size: 28px; line-height: 1.3; color: ${ink.fgSoft};`,
		nights: `display: flex; flex-direction: column; margin-top: 24px; border-top: 2px solid ${ink.line};`,
		night: `width: 250px; flex-shrink: 0; ${HEADING} font-size: 30px; line-height: 1; white-space: nowrap;`,
		event: `${clamp(1)} flex-shrink: 1; font-size: 28px; color: ${ink.fg};`,
		with: `${clamp(1)} flex-shrink: 0; max-width: 360px; margin-left: 24px; font-size: 24px; color: ${ink.fgMuted};`
	};

	/** How many squares a tile of the maze spans. */
	const TILE = 5;

	/**
	 * A venue's or a party's backdrop: the 10 PRINT maze, its falling and rising diagonals each in one of the name's
	 * colors, like a floor plan of rooms and corridors. Strongest along the right, fading toward the words. In its loop a
	 * few tiles turn their diagonal and back.
	 */
	function backdrop(name: string, own: CardColors | null): Backdrop {
		const { seed, ground, colors } = lookOf(name, own);
		const walls = maze(seed, COLS, ROWS, TILE);

		const loop =
			(t: number): Paint =>
			(x, y) => {
				const wall = walls(x, y, t);

				if (!wall) return null;
				const strength = 0.06 + 0.94 * Math.max(ramp(x, COLS * 0.55, COLS) * (1 - ramp(y, ROWS * 0.55, ROWS)), ramp(ROWS * 0.22 - y, 0, ROWS * 0.22) * ramp(x, COLS * 0.3, COLS * 0.7));

				return [colors[wall - 1], strength];
			};

		return { paint: loop(0), ground, loop };
	}
</script>

<script lang="ts">
	import { titleSize } from '../fit.ts';
	import { CARD, GUTTER } from '../style.ts';
	import Artwork from './Artwork.svelte';
	import CardFrame from './CardFrame.svelte';
	import PixelField from './PixelField.svelte';

	/**
	 * A venue's or a party's link preview: its picture, name, kind and place, then its next few nights, for which the
	 * picture and name get smaller.
	 */
	let { name, kind, place, picture, nights, colors = null }: SpaceCardProps = $props();

	const PICTURE = $derived(pictureSize(nights.length));

	const size = $derived(
		titleSize(name, { width: CARD.width - 2 * GUTTER - PICTURE - GAP, lines: 2, max: nights.length ? 64 : 88, min: 44 })
	);

	const look = $derived(backdrop(name, colors));

</script>

<CardFrame>
	{#snippet background()}<PixelField {...look} />{/snippet}
	<div style="display: flex; align-items: center; flex-grow: 1;">
		<Artwork src={picture} {name} size={PICTURE} />
		<div style={styles.words}>
			<div style={`${styles.kind} align-self: flex-start; max-width: 100%;`}>{kind}</div>
			<div style={`${styles.name} font-size: ${size}px; line-height: 1.02; align-self: flex-start; max-width: 100%;`}>{name}</div>
			{#if place}<div style={`${styles.place} align-self: flex-start; max-width: 100%;`}>{place}</div>{/if}
		</div>
	</div>
	{#if nights.length}
		<div style={`${styles.nights}`}>
			{#each nights as night, i (i)}
				<div style="display: flex; align-items: center; padding-top: 14px;">
					<span style={styles.night}>{night.night}</span>
					<span style={styles.event}>{night.name}</span>
					{#if night.with}<span style={styles.with}>{night.with}</span>{/if}
				</div>
			{/each}
		</div>
	{/if}
</CardFrame>
