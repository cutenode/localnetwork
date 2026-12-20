<script module lang="ts">
	import { INK, rng } from '#lib/cover/render.ts';
	import { numeral } from '../numeral.ts';
	import { COLS, lookOf, type Paint, PITCH, ROWS, shade } from '../pixels.ts';
	import { CARD, clamp, GUTTER, ink, MONO, TITLE } from '../style.ts';
	import type { ListCardProps } from './ListCard.svelte';

	/** How many frames the card's loop takes to come round (list-loop.ts): frame LOOP_FRAMES draws as frame 0 does. */
	export const LOOP_FRAMES = 48;

	/** How wide each block is, and the gap between two, in points. */
	const [COLUMN, GAP] = [300, 24];

	/** The grid row the blocks stand on: just above where every backdrop fades out for the footer. */
	const FLOOR = 47;

	/** How far down the card the words on a block may start, in points from the content's top (CardFrame's padding). */
	const [PADDING, WORDS] = [64, 110];

	/** How many pieces of confetti fall. */
	const PIECES = 70;

	const TAU = Math.PI * 2;

	/**
	 * Each part's style, built once from the theme's values, since none of it changes with the props. Written into the
	 * markup, each value would be checked for null on every draw.
	 */
	const styles = {
		header: 'display: flex; align-items: baseline;',
		title: `${TITLE} font-size: 40px; line-height: 1;`,
		summary: `${clamp(1)} max-width: 700px; margin-left: 18px; font-size: 20px; color: ${ink.fgMuted};`,
		rest: `${clamp(1)} margin-top: 10px; font-family: ${MONO}; font-size: 18px; color: ${ink.fgSubtle};`,
		place: `display: flex; flex-direction: column; align-items: center; justify-content: flex-end; position: absolute; top: ${WORDS}px; width: ${COLUMN}px;`,
		name: `${clamp(2)} max-width: ${COLUMN}px; line-height: 1.15; text-align: center; color: ${ink.fg};`,
		note: `${clamp(1)} max-width: ${COLUMN}px; margin-top: 4px; font-size: 18px; color: ${ink.fgMuted};`,
		detail: `margin-top: 4px; font-family: ${MONO}; font-size: 18px; color: ${ink.fgSoft};`,
		empty: `display: flex; flex-grow: 1; align-items: center; font-size: 30px; color: ${ink.fgMuted};`
	};

	/**
	 * The top three rows' blocks, left to right second, first, third and centered: each row's place, its block's left
	 * and top in grid cells, as tall as its share of the first's, and the face of its place cut into it.
	 */
	function podiumOf(rows: ListCardProps['rows']) {
		const order = [1, 0, 2].filter((i) => i < rows.length);
		const left = GUTTER + (CARD.width - 2 * GUTTER - order.length * COLUMN - (order.length - 1) * GAP) / 2;

		return order.map((i, k) => {
			const tall = Math.round(6 + (rows[i].share ?? 0) * 12);

			return {
				i,
				x: Math.floor((left + k * (COLUMN + GAP)) / PITCH),
				top: FLOOR - tall,
				face: numeral(String(i + 1), tall >= 18 ? 2 : 1)
			};
		});
	}

	/**
	 * The backdrop at `frame` of the loop: the blocks, lit along the top in their row's color, and confetti falling one
	 * or two card heights a loop as it sways, so every piece is back where it started when the loop comes round.
	 */
	function podium(title: string, blocks: ReturnType<typeof podiumOf>, frame: number): Paint {
		const { colors, ground, seed } = lookOf(title);
		const turn = (frame % LOOP_FRAMES) / LOOP_FRAMES;
		const width = COLUMN / PITCH;
		const random = rng(seed);
		// Each piece's cell, keyed y * 1000 + x so one swayed past an edge stays off the next row.
		const confetti = new Set<number>();

		for (let n = 0; n < PIECES; n++) {
			const speed = 1 + Math.floor(random() * 2);
			const [x, y, phase] = [Math.floor(random() * COLS), random() * ROWS, random()];
			const fallen = Math.floor((y + turn * speed * ROWS) % ROWS);
			const sway = Math.round(1.5 * Math.sin(TAU * (turn * speed + phase)));
			confetti.add(fallen * 1000 + x + sway);
		}

		return (x, y) => {
			const block = blocks.find((at) => x >= at.x && x < at.x + width && y >= at.top && y < FLOOR);

			if (block) {
				const color = colors[block.i % 3];
				const inset = Math.floor((width - block.face.width) / 2);

				if (block.face.lit(x - block.x - inset, y - block.top - 2)) return [INK, 1];

				return y === block.top ? [color, 1] : [shade(color, ground, 0.7), 0.9];
			}

			return y < FLOOR && confetti.has(y * 1000 + x) ? [colors[(x + y) % 3], 1] : null;
		};
	}
</script>

<script lang="ts">
	import CardFrame from './CardFrame.svelte';
	import PixelField from './PixelField.svelte';

	/**
	 * The charts' link preview, the podium: the top three on blocks with their names, artists and plays on top, and the
	 * fourth and fifth on a line under the title. `frame` is the loop's (LOOP_FRAMES): only the confetti moves.
	 */
	let { title, summary, rows, empty, frame = 0 }: ListCardProps & { frame?: number } = $props();

	const blocks = $derived(podiumOf(rows));

	const ground = $derived(lookOf(title).ground);

	const paint = $derived(podium(title, blocks, frame));

	const rest = $derived(rows.slice(3));
</script>

<CardFrame>
	{#snippet background()}<PixelField {paint} {ground} />{/snippet}
	<div style={styles.header}>
		<span style={styles.title}>{title}</span>
		<span style={styles.summary}>{summary}</span>
	</div>
	{#if rest.length}
		<div style={styles.rest}>{rest.map((row) => `${row.lead} ${row.name}`).join('  ·  ')}</div>
	{/if}
	{#each blocks as { i, x, top } (i)}
		{@const row = rows[i]}
		<div style={`${styles.place} left: ${x * PITCH - GUTTER}px; height: ${top * PITCH - PADDING - WORDS - 16}px;`}>
			<span style={`${styles.name} font-size: ${i ? 24 : 30}px;`}>{row.name}</span>
			{#if row.note}<span style={styles.note}>{row.note}</span>{/if}
			{#if row.detail}<span style={styles.detail}>{row.detail}</span>{/if}
		</div>
	{:else}
		<div style={styles.empty}>{empty}</div>
	{/each}
</CardFrame>
