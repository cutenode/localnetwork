<script module lang="ts">
	import { INK } from '#lib/cover/render.ts';
	import { titleSize } from '../fit.ts';
	import { lookOf, type Paint, shade } from '../pixels.ts';
	import { clamp, ink, MONO, TITLE } from '../style.ts';
	import { type ListCardProps, placeAt, TAU, turn } from './list.ts';

	/** How wide the words on the left may run, in points. */
	const WORDS = 470;

	/** The scope's middle and reach, in grid cells. */
	const [CX, CY, R] = [86, 23, 21];

	/**
	 * Where each rank's blip sits: how far out, as a share of the reach, and its bearing, as a share of a turn. The first
	 * is nearest the middle, and the bearings keep the names beside them from meeting.
	 */
	const SPOTS = [
		[0.22, 0.62],
		[0.55, -0.15],
		[0.72, 0.36],
		[0.85, 0.8],
		[0.9, -0.36]
	] as const;

	/** How wide a blip's name may run, in points. */
	const LABEL = 200;

	const styles = {
		words: `display: flex; flex-direction: column; width: ${WORDS}px;`,
		title: `display: flex; ${TITLE} line-height: 1;`,
		summary: `${clamp(3)} margin-top: 18px; font-size: 30px; line-height: 1.3; color: ${ink.fgSoft};`,
		empty: `display: flex; margin-top: 24px; font-size: 26px; color: ${ink.fgMuted};`,
		label: `display: flex; flex-direction: column; width: ${LABEL}px;`,
		name: `${clamp(1)} max-width: ${LABEL}px; line-height: 1.1; color: ${ink.fg};`,
		detail: `margin-top: 2px; font-family: ${MONO}; font-size: 18px; color: ${ink.fgMuted}; white-space: nowrap;`
	};

	/**
	 * Each row's blip, from the rows as they are: at its rank's spot, as big as its share of the first's DJs, and
	 * whether its name goes on its left, where it's on the scope's left.
	 */
	export function blipsOf(rows: ListCardProps['rows']) {
		return rows.map((row, i) => {
			const [out, bearing] = SPOTS[i];
			const angle = TAU * bearing;

			return {
				x: CX + Math.cos(angle) * R * out,
				y: CY + Math.sin(angle) * R * out,
				angle: (angle + TAU) % TAU,
				r: 0.9 + 1.6 * Math.sqrt(row.share ?? 0),
				left: Math.cos(angle) < -0.2
			};
		});
	}

	/**
	 * The backdrop at `frame` of the loop: the scope's rings and cross hairs, its sweep going round once a loop with a
	 * short trail, and each blip flaring white as the sweep passes it.
	 */
	function radar(title: string, blips: ReturnType<typeof blipsOf>, frame: number): Paint {
		const { colors, ground } = lookOf(title);
		const sweep = TAU * turn(frame);
		const ring = shade(colors[1], ground, 0.55);
		const trail = shade(colors[0], ground, 0.35);
		/** How long ago the sweep passed `angle`, 0 (just now) to 1 (a whole turn ago). */
		const since = (angle: number) => ((((sweep - angle) % TAU) + TAU) % TAU) / TAU;
		const onRing = (d: number) => [R, (R * 2) / 3, R / 3].some((at) => Math.abs(d - at) < 0.5);

		return (x, y) => {
			const blip = blips.find((at) => Math.hypot(x - at.x, y - at.y) <= at.r);

			if (blip) {
				const age = since(blip.angle);

				return age < 0.12 ? [INK, 1] : [colors[2], 1 - age * 0.5];
			}

			const [dx, dy] = [x - CX, y - CY];
			const d = Math.hypot(dx, dy);

			if (d > R + 0.5) return null;
			const age = since((Math.atan2(dy, dx) + TAU) % TAU);

			if (age < 0.01 && d > 1) return [colors[0], 1];

			if (age < 0.1) return [trail, 0.75 - age * 6];

			if (onRing(d)) return [ring, 0.8];

			return (dx === 0 || dy === 0) && d % 2 < 1 ? [ring, 0.5] : null;
		};
	}
</script>

<script lang="ts">
	import CardFrame from './CardFrame.svelte';
	import type { ListFrameProps } from './list.ts';
	import PixelField from './PixelField.svelte';

	/**
	 * Find DJs' link preview, the radar: its words on the left, and on the right its cities as blips on a radar scope,
	 * each named with its count. `frame` is the loop's (list.ts): only the sweep and the blips' flare move.
	 */
	let { title, summary, rows, empty, frame = 0 }: ListFrameProps = $props();

	const look = $derived(lookOf(title));

	const size = $derived(titleSize(title, { width: WORDS, lines: 1, max: 84, min: 48 }));

	const blips = $derived(blipsOf(rows));

	const paint = $derived(radar(title, blips, frame));
</script>

<CardFrame>
	{#snippet background()}<PixelField {paint} ground={look.ground} />{/snippet}
	<div style={styles.words}>
		<div style={`${styles.title} font-size: ${size}px;`}>{title}</div>
		<div style={styles.summary}>{summary}</div>
		{#if !rows.length}<div style={styles.empty}>{empty}</div>{/if}
	</div>
	{#each blips as blip, i (i)}
		{@const row = rows[i]}
		<div style={`${styles.label} ${placeAt(blip.left ? blip.x - blip.r - 22 : blip.x + blip.r + 1.6, blip.y - 2.2)} align-items: ${blip.left ? 'flex-end' : 'flex-start'};`}>
			<span style={`${styles.name} font-size: ${i ? 22 : 28}px;`}>{row.name}</span>
			<span style={styles.detail}>{row.detail}</span>
		</div>
	{/each}
</CardFrame>
