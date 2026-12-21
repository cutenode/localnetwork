<script module lang="ts">
	import { titleSize } from '../fit.ts';
	import { addLight, COLS, lookOf, type Paint, ROWS } from '../pixels.ts';
	import { clamp, ink, MONO, TITLE } from '../style.ts';
	import { TAU, turn } from './list.ts';

	/** How wide the bill's words may run, in points. */
	const WIDTH = 980;

	/** The first three nights' largest and smallest sizes, a size down each from the one before, as a lineup bills it. */
	const [MAX, MIN] = [
		[56, 40, 30],
		[36, 28, 24]
	];

	/** How far a stage light's beam reaches before it's faded out, in grid cells, and how wide it is, in radians. */
	const [THROW, BEAM] = [110, 0.1];

	const styles = {
		bill: 'display: flex; flex-direction: column; align-items: center; flex-grow: 1;',
		title: `display: flex; ${TITLE} line-height: 0.95;`,
		summary: `${clamp(1)} margin-top: 14px; max-width: ${WIDTH}px; font-family: ${MONO}; font-size: 18px; letter-spacing: 0.08em; color: ${ink.fgMuted};`,
		running: 'display: flex; flex-direction: column; align-items: center; justify-content: center; flex-grow: 1;',
		row: `display: flex; align-items: baseline; justify-content: center; max-width: ${WIDTH}px;`,
		night: `margin-right: 14px; font-family: ${MONO}; white-space: nowrap;`,
		name: `${clamp(1)} ${TITLE} line-height: 1.1;`,
		rest: `${clamp(1)} margin-top: 12px; max-width: ${WIDTH}px; font-size: 24px; color: ${ink.fgMuted};`,
		empty: `display: flex; font-size: 30px; color: ${ink.fgMuted};`
	};

	/**
	 * The backdrop at `frame` of the loop: two stage lights from the bottom corners in the title's first two colors,
	 * each beam swinging in and back once a loop, brightest near its lamp, and where they cross, the two lights added.
	 */
	export function stageLights(title: string, frame: number): Paint {
		const { colors } = lookOf(title);
		const t = turn(frame);
		const crossed = addLight(colors[0], colors[1]);

		const lamps = [
			{ x: -4, aim: -Math.PI / 3.1 + 0.32 * Math.sin(TAU * t), color: colors[0] },
			{ x: COLS + 4, aim: -Math.PI + Math.PI / 3.1 + 0.32 * Math.sin(TAU * (t + 0.5)), color: colors[1] }
		];

		return (x, y) => {
			const lit = lamps.flatMap((lamp) => {
				const off = Math.abs(Math.atan2(y - ROWS - 2, x - lamp.x) - lamp.aim);
				const far = Math.hypot(x - lamp.x, y - ROWS - 2) / THROW;

				return off > BEAM ? [] : [{ color: lamp.color, strength: (1 - off / BEAM) * 0.5 + 0.5 * (1 - far) }];
			});

			// Two lights add up in brightness as well as color.
			if (lit.length === 2) return [crossed, Math.min(1, (lit[0].strength + lit[1].strength) * 0.85)];

			return lit.length ? [lit[0].color, lit[0].strength * 0.85] : null;
		};
	}
</script>

<script lang="ts">
	import CardFrame from './CardFrame.svelte';
	import type { ListFrameProps } from './list.ts';
	import PixelField from './PixelField.svelte';

	/**
	 * The Shows page's link preview, the bill: a gig poster with the page's name set huge, then the next nights as a
	 * running order, each a size down from the one before, and the fourth and fifth on one line. `frame` is the loop's
	 * (list.ts): only the stage lights move.
	 */
	let { title, summary, rows, empty, frame = 0 }: ListFrameProps = $props();

	const look = $derived(lookOf(title));

	const size = $derived(titleSize(title, { width: WIDTH, lines: 1, max: 132, min: 64 }));

	const paint = $derived(stageLights(title, frame));

	const rest = $derived(rows.slice(3));
</script>

<CardFrame>
	{#snippet background()}<PixelField {paint} ground={look.ground} />{/snippet}
	<div style={styles.bill}>
		<div style={`${styles.title} font-size: ${size}px;`}>{title}</div>
		<div style={styles.summary}>{summary.toUpperCase()}</div>
		<div style={styles.running}>
			{#each rows.slice(0, 3) as row, i (i)}
				{@const fitted = titleSize(row.name, { width: WIDTH - 200, lines: 1, max: MAX[i], min: MIN[i] })}
				<div style={`${styles.row} margin-top: ${i ? 10 : 0}px;`}>
					<span style={`${styles.night} font-size: ${Math.round(fitted * 0.42)}px; color: ${look.colors[0]};`}>{row.lead.toUpperCase()}</span>
					<span style={`${styles.name} font-size: ${fitted}px; color: ${i ? ink.fgSoft : ink.fg};`}>{row.name}</span>
				</div>
			{:else}
				<div style={styles.empty}>{empty}</div>
			{/each}
			{#if rest.length}
				<div style={styles.rest}>{rest.map((row) => row.name).join('  ·  ')}</div>
			{/if}
		</div>
	</div>
</CardFrame>
