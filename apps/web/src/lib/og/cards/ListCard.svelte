<script module lang="ts">
	import { INK } from '#lib/cover/render.ts';
	import { type Backdrop, COLS, lookOf, type Paint, ramp, shade } from '../pixels.ts';
	import { clamp, HEADING, ink, MONO, TITLE } from '../style.ts';

	/**
	 * What a list page's card shows (the charts, Find DJs, Shows, Artists): what the page is, what it lists, and its first
	 * few rows. A row's `lead` is its rank or its night, as `lead` says, and `share` is its count over the top row's,
	 * drawn as a bar behind it.
	 */
	export type ListCardProps = {
		title: string;
		summary: string;
		lead: 'rank' | 'night' | null;
		rows: { lead: string; name: string; note: string | null; detail: string | null; share: number | null }[];
		/** What the card says with no rows. */
		empty: string;
	};

	/** The most rows a list card has room for under its title. */
	export const ROWS = 5;

	/**
	 * Each part's style, built once from the theme's values, since none of it changes with the props. Written into the
	 * markup, each value would be checked for null on every draw.
	 */
	const styles = {
		title: `display: flex; ${TITLE}`,
		summary: `${clamp(1)} margin-top: 14px; font-size: 30px; line-height: 1.3; color: ${ink.fgSoft};`,
		rows: `display: flex; flex-direction: column; margin-top: 24px; border-top: 2px solid ${ink.line};`,
		bar: `border-radius: 8px; background-color: ${ink.raised};`,
		lead: {
			rank: `display: flex; flex-shrink: 0; position: relative; width: 56px; font-family: ${MONO}; font-size: 26px; color: ${ink.fgSubtle}; line-height: 1; white-space: nowrap;`,
			night: `display: flex; flex-shrink: 0; position: relative; width: 230px; ${HEADING} font-size: 28px; line-height: 1; white-space: nowrap;`
		},
		name: `${clamp(1)} flex-shrink: 1; position: relative; font-size: 28px; color: ${ink.fg};`,
		note: `${clamp(1)} flex-shrink: 0; max-width: 360px; position: relative; margin-left: 16px; font-size: 24px; color: ${ink.fgMuted};`,
		detail: `flex-shrink: 0; position: relative; margin-left: auto; padding-left: 24px; font-family: ${MONO}; font-size: 24px; color: ${ink.fgMuted}; white-space: nowrap;`,
		empty: `display: flex; padding-top: 18px; font-size: 28px; color: ${ink.fgMuted};`
	};

	/** The row of squares the backdrop's skyline stands on: level with the foot of the title. */
	const BASE = 15;

	/**
	 * A list page's backdrop: its rows as a skyline across the top right, a block each in order, as tall as its share of
	 * the top row's (or stepping down by rank without one), lit from the top in the title's colors and fading toward the
	 * title. Blocks stand on the line above the rows.
	 */
	function backdrop(title: string, rows: ListCardProps['rows']): Backdrop {
		const { seed, ground, colors } = lookOf(title);
		const [from, room] = [Math.round(COLS * 0.5), Math.round(COLS * 0.5)];
		const shown = rows.length ? rows : [{ share: 0.2 }];
		const width = room / shown.length;
		const tall = shown.map((row, i) => Math.max(2, Math.round((row.share ?? 1 - i * 0.18) * (BASE - 1))));
		const facade = shade(colors[1], ground, 0.75);

		const paint: Paint = (x, y) => {
			const at = (x - from) / width;

			if (at < 0 || y >= BASE || at % 1 > 0.86) return null;
			const top = BASE - tall[Math.floor(at)];
			const fade = 0.6 + 0.4 * ramp(x, from, COLS);

			if (y < top) return null;

			if (y === top) return [colors[0], fade];
			const lit = Math.imul(x * 374761393 + y * 668265263, seed | 1) >>> 28;
			const window = (x - Math.ceil(from + Math.floor(at) * width)) % 2 === 1 && y % 2 !== top % 2;

			if (!window || lit < 7) return [facade, fade];

			return [lit > 14 ? INK : colors[1], fade];
		};

		return { paint, ground };
	}
</script>

<script lang="ts">
	import { titleSize } from '../fit.ts';
	import { CARD, GUTTER } from '../style.ts';
	import CardFrame from './CardFrame.svelte';
	import PixelField from './PixelField.svelte';

	/** A list page's link preview: its title and summary, then its first rows, ranked or by night. */
	let { title, summary, lead, rows, empty }: ListCardProps = $props();

	const size = $derived(titleSize(title, { width: CARD.width - 2 * GUTTER, lines: 1, max: 80, min: 48 }));

	const look = $derived(backdrop(title, rows));

</script>

<CardFrame>
	{#snippet background()}<PixelField {...look} />{/snippet}
	<div style={`${styles.title} font-size: ${size}px; line-height: 1; align-self: flex-start; max-width: 100%;`}>{title}</div>
	<div style={`${styles.summary} align-self: flex-start; max-width: 100%;`}>{summary}</div>
	<div style={`${styles.rows}`}>
		{#each rows as row, i (i)}
			<div style="display: flex; align-items: center; position: relative; height: 56px; padding: 0 16px;">
				{#if row.share !== null}<div style={`display: flex; position: absolute; left: 0; top: 8px; bottom: 8px; width: ${Math.round(row.share * 100)}%; ${styles.bar}`}></div>{/if}
				{#if lead}<span style={styles.lead[lead]}>{row.lead}</span>{/if}
				<span style={styles.name}>{row.name}</span>
				{#if row.note}<span style={styles.note}>{row.note}</span>{/if}
				{#if row.detail}<span style={styles.detail}>{row.detail}</span>{/if}
			</div>
		{:else}
			<div style={styles.empty}>{empty}</div>
		{/each}
	</div>
</CardFrame>
