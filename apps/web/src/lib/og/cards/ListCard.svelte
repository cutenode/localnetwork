<script module lang="ts">
	import { INK } from '#lib/cover/render.ts';
	import { numeral } from '../numeral.ts';
	import { COLS, lookOf, type Paint, PITCH, ramp, shade } from '../pixels.ts';
	import { CARD, clamp, GUTTER, HEADING, ink, MONO, TITLE } from '../style.ts';

	/**
	 * What a list page's card shows (the charts, Find DJs, Shows, Artists): what the page is, what it lists, and its first
	 * few rows. A row's `lead` is its rank or its night, as `lead` says.
	 */
	export type ListCardProps = {
		title: string;
		summary: string;
		lead: 'rank' | 'night';
		rows: { lead: string; name: string; note: string | null; detail: string | null }[];
		/** What the card says with no rows. */
		empty: string;
	};

	/** The most rows a list card has room for: the first, and the rest on one line. */
	export const ROWS = 5;

	/** How many frames the card's loop takes to come round (list-loop.ts): frame LOOP_FRAMES draws as frame 0 does. */
	export const LOOP_FRAMES = 48;

	/** The grid cell the numeral's top right is set back to, from the card's top right. */
	const [RIGHT, TOP] = [7, 6];

	/** How wide the glint is across the numeral, in cells. */
	const GLINT = 5;

	/**
	 * Each part's style, built once from the theme's values, since none of it changes with the props. Written into the
	 * markup, each value would be checked for null on every draw.
	 */
	const styles = {
		header: 'display: flex; align-items: baseline;',
		title: `${TITLE} flex-shrink: 0; font-size: 30px; line-height: 1;`,
		summary: `${clamp(1)} flex-shrink: 1; margin-left: 18px; font-size: 20px; color: ${ink.fgMuted};`,
		first: 'display: flex; flex-direction: column; justify-content: center; flex-grow: 1;',
		night: `${HEADING} font-size: 34px; line-height: 1; margin-bottom: 14px; color: ${ink.fgSoft};`,
		name: `${clamp(2)} ${TITLE} line-height: 1.02;`,
		about: 'display: flex; align-items: baseline; margin-top: 16px;',
		note: `${clamp(1)} font-size: 30px; color: ${ink.fgSoft};`,
		detail: `margin-left: 20px; font-family: ${MONO}; font-size: 24px; color: ${ink.fgMuted}; white-space: nowrap;`,
		rest: `display: flex; padding-top: 14px; border-top: 2px solid ${ink.line};`,
		row: 'display: flex; align-items: baseline; flex-shrink: 1; min-width: 0; margin-right: 28px;',
		lead: `font-family: ${MONO}; font-size: 18px; color: ${ink.fgSubtle}; flex-shrink: 0; margin-right: 10px; white-space: nowrap;`,
		rowName: `${clamp(1)} font-size: 22px; color: ${ink.fgSoft};`,
		empty: `display: flex; flex-grow: 1; align-items: center; font-size: 34px; color: ${ink.fgMuted};`
	};

	/**
	 * The first row's number as a giant pixel numeral on the right: its rank, or the day of its night (the lead's first
	 * number), or 0 with no rows. Where it stands, in grid cells, the box its face takes and how wide the words to its
	 * left may run, in points. Only the face changes from frame to frame (list-loop.ts).
	 */
	export function placeNumeral(first: ListCardProps['rows'][number] | undefined) {
		const [digits] = first?.lead.match(/\d+/) ?? ['0'];
		const face = numeral(digits, digits.length > 1 ? 4 : 5);
		const at = { x: COLS - RIGHT - face.width, y: TOP };

		return {
			face,
			at,
			box: { left: at.x * PITCH, top: at.y * PITCH, width: face.width * PITCH, height: face.height * PITCH },
			room: CARD.width - 2 * GUTTER - (face.width + 4) * PITCH
		};
	}

	/**
	 * The backdrop at `frame` of the loop: the numeral lit in the title's first color, each square casting two down to its
	 * left for depth, on a floor that fades out to the left. A glint crosses it diagonally once a loop, off it at the
	 * loop's start and end, so the loop comes round without a jump.
	 */
	export function headliner(title: string, { face, at }: ReturnType<typeof placeNumeral>, frame: number): Paint {
		const { ground, colors } = lookOf(title);
		const side = shade(colors[1], ground, 0.55);
		const floor = shade(colors[2], ground, 0.3);
		const glint = -2 * GLINT + ((frame % LOOP_FRAMES) / LOOP_FRAMES) * (face.width + face.height + 4 * GLINT);

		return (x, y) => {
			const [gx, gy] = [x - at.x, y - at.y];

			if (face.lit(gx, gy)) {
				const along = gx + gy - glint;

				return [along >= 0 && along < GLINT ? INK : colors[0], 1];
			}

			if (face.lit(gx + 1, gy - 1) || face.lit(gx + 2, gy - 2)) return [side, 1];

			return y === at.y + face.height + 2 ? [floor, ramp(x, at.x - 24, at.x + 4)] : null;
		};
	}
</script>

<script lang="ts">
	import { titleSize } from '../fit.ts';
	import CardFrame from './CardFrame.svelte';
	import PixelField from './PixelField.svelte';

	/**
	 * A list page's link preview, the headliner: its first row alone, as big as its name allows, with its number as a
	 * giant pixel numeral beside it, and the rest on one line at the foot. `frame` is the loop's (LOOP_FRAMES): only the
	 * numeral's glint moves.
	 */
	let { title, summary, lead, rows, empty, frame = 0 }: ListCardProps & { frame?: number } = $props();

	const [first, ...rest] = $derived(rows);

	const placed = $derived(placeNumeral(first));

	const look = $derived(lookOf(title));

	const paint = $derived(headliner(title, placed, frame));
</script>

<CardFrame>
	{#snippet background()}<PixelField {paint} ground={look.ground} />{/snippet}
	<div style={`${styles.header} max-width: ${placed.room}px;`}>
		<span style={`${styles.title} color: ${look.colors[0]};`}>{title}</span>
		<span style={styles.summary}>{summary}</span>
	</div>
	{#if first}
		{@const size = titleSize(first.name, { width: placed.room, lines: 2, max: 92, min: 48 })}
		<div style={`${styles.first} max-width: ${placed.room}px;`}>
			{#if lead === 'night'}<span style={styles.night}>{first.lead}</span>{/if}
			<div style={`${styles.name} font-size: ${size}px;`}>{first.name}</div>
			<div style={styles.about}>
				{#if first.note}<span style={styles.note}>{first.note}</span>{/if}
				{#if first.detail}<span style={styles.detail}>{first.detail}</span>{/if}
			</div>
		</div>
		{#if rest.length}
			<div style={styles.rest}>
				{#each rest as row, i (i)}
					<div style={styles.row}>
						<span style={styles.lead}>{row.lead}</span>
						<span style={styles.rowName}>{row.name}</span>
					</div>
				{/each}
			</div>
		{/if}
	{:else}
		<div style={`${styles.empty} max-width: ${placed.room}px;`}>{empty}</div>
	{/if}
</CardFrame>
