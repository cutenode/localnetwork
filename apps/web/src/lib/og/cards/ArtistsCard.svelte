<script module lang="ts">
	import { INK, TRACK } from '#lib/cover/render.ts';
	import { titleSize } from '../fit.ts';
	import { lookOf, type Paint, PITCH, shade } from '../pixels.ts';
	import { clamp, ink, MONO, TITLE } from '../style.ts';
	import { CONTENT_WIDTH, type ListCardProps, placeAt, turn } from './list.ts';

	/** The mix's ends and middle row, in grid cells, and how far its loudest peak reaches either side. */
	const [FROM, TO, MID, REACH] = [7, 113, 33, 7];

	/** The gap between one stretch's words and the next's, in points. */
	const GAP = 14;

	/** The smallest a name is set, in points: every name fits its stretch on one line at this size or larger. */
	const NAME = 18;

	/** How many beats a loop has: 120 BPM over its 2 s. */
	const BEATS = 4;

	const styles = {
		title: `display: flex; ${TITLE} line-height: 1;`,
		summary: `${clamp(1)} margin-top: 12px; font-size: 26px; color: ${ink.fgSoft};`,
		over: 'display: flex; align-items: flex-end; height: 56px;',
		name: `${clamp(1)} line-height: 1.1; color: ${ink.fg};`,
		under: 'display: flex; flex-direction: column;',
		detail: `font-family: ${MONO}; font-size: 18px; color: ${ink.fgSoft}; white-space: nowrap;`,
		note: `${clamp(1)} font-size: 18px; color: ${ink.fgMuted};`,
		empty: `display: flex; flex-grow: 1; align-items: center; font-size: 30px; color: ${ink.fgMuted};`
	};

	/**
	 * The fewest grid cells a stretch takes for `name` to fit over it on one line at NAME points, up to `most`, past which
	 * it's cut with an ellipsis. At least two, so even an empty name's words have room.
	 */
	function cellsFor(name: string, most: number) {
		let cells = 2;

		while (cells < most && titleSize(name, { width: cells * PITCH - GAP, lines: 1, max: NAME, min: NAME - 1 }) < NAME) {
			cells += 1;
		}

		return cells;
	}

	/**
	 * Each row's stretch of the mix: its first grid cell and how many it takes, each wide enough for its name (or an even
	 * share of the mix, for a name too long for that) and the rest of the mix shared out by the square root of its share.
	 * Its two colors, the edge's and the body's, are its own generated ones where they differ from the stretch before's,
	 * or the first track colors that do, so no two stretches side by side look like one.
	 */
	export function stretchesOf(rows: ListCardProps['rows']) {
		const needs = rows.map((row) => cellsFor(row.name, Math.floor((TO - FROM) / rows.length)));
		const weights = rows.map((row) => Math.sqrt(row.share ?? 0));
		const spare = TO - FROM - needs.reduce((sum, cells) => sum + cells, 0);
		const total = weights.reduce((sum, weight) => sum + weight, 0) || 1;
		let [x, before]: [number, string[]] = [FROM, []];

		return rows.map((row, i) => {
			const look = lookOf(row.name);
			const [edge, body] = [...new Set([...look.colors, ...TRACK])].filter((color) => !before.includes(color));
			const stretch = { x, w: needs[i] + Math.floor((weights[i] / total) * spare), seed: look.seed, edge, body };
			[x, before] = [x + stretch.w, [edge, body]];

			return stretch;
		});
	}

	/** A seeded number from 0 to 1 for column `x` of a stretch. */
	const grain = (x: number, seed: number) => (Math.imul(x * 374761393 + 668265263, seed | 1) >>> 0) / 2 ** 32;

	/**
	 * The backdrop at `frame` of the loop: each stretch's waveform in its colors, a white playhead crossing the whole mix
	 * once a loop (off it at both ends), and the waveform kicking on each beat.
	 */
	function mix(title: string, stretches: ReturnType<typeof stretchesOf>, frame: number): Paint {
		const { ground } = lookOf(title);
		const kick = 1 + 0.25 * Math.max(0, 1 - ((turn(frame) * BEATS) % 1) * 4);
		const head = FROM - 4 + turn(frame) * (TO - FROM + 8);
		const bodies = stretches.map(({ body }) => shade(body, ground, 0.25));

		return (x, y) => {
			const k = stretches.findIndex((at) => x >= at.x && x < at.x + at.w);

			if (k < 0) return null;
			const { x: from, w, seed, edge } = stretches[k];

			// A column's gap between one stretch and the next.
			if (x === from + w - 1 && k < stretches.length - 1) return null;
			// A loudness for each column: slow swells and fast detail, fading in and out at the stretch's ends.
			const swell = 0.55 + 0.45 * Math.sin((x - from) * 0.35 + seed);
			const fade = Math.min(1, (x - from + 1) / 3, (from + w - x) / 3);
			const height = Math.round(REACH * kick * fade * (0.35 + 0.65 * swell * (0.6 + 0.4 * grain(x, seed))));
			const off = Math.abs(y - MID);

			if (Math.abs(x - head) < 0.5 && off <= REACH + 2) return [INK, 1];

			if (off > height) return null;
			const near = Math.max(0, 1 - Math.abs(x - head) / 10);

			if (near > 0.5) return [INK, near];

			return [off > height - 1 ? edge : bodies[k], 0.85 + near];
		};
	}
</script>

<script lang="ts">
	import CardFrame from './CardFrame.svelte';
	import type { ListFrameProps } from './list.ts';
	import PixelField from './PixelField.svelte';

	/**
	 * The Artists page's link preview, the mix: its artists as one DJ mix's waveform, each a stretch of it in its own
	 * colors, named over it with its plays and DJs under. `frame` is the loop's (list.ts): only the waveform's kick and
	 * the playhead move.
	 */
	let { title, summary, rows, empty, frame = 0 }: ListFrameProps = $props();

	const look = $derived(lookOf(title));

	const size = $derived(titleSize(title, { width: CONTENT_WIDTH, lines: 1, max: 60, min: 44 }));

	const stretches = $derived(stretchesOf(rows));

	const paint = $derived(mix(title, stretches, frame));
</script>

<CardFrame>
	{#snippet background()}<PixelField {paint} ground={look.ground} />{/snippet}
	<div style={`${styles.title} font-size: ${size}px;`}>{title}</div>
	<div style={styles.summary}>{summary}</div>
	{#each stretches as stretch, i (i)}
		{@const row = rows[i]}
		{@const width = stretch.w * PITCH - GAP}
		{@const fitted = titleSize(row.name, { width, lines: 1, max: i ? 22 : 30, min: NAME })}
		<div style={`${styles.over} ${placeAt(stretch.x, MID - REACH - 7.2)} width: ${width}px;`}>
			<span style={`${styles.name} max-width: ${width}px; font-size: ${fitted}px;`}>{row.name}</span>
		</div>
		<div style={`${styles.under} ${placeAt(stretch.x, MID + REACH + 3.2)} width: ${width}px;`}>
			<span style={styles.detail}>{row.detail}</span>
			<span style={`${styles.note} max-width: ${width}px;`}>{row.note}</span>
		</div>
	{:else}
		<div style={styles.empty}>{empty}</div>
	{/each}
</CardFrame>
