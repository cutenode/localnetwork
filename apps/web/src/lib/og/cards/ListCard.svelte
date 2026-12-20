<script module lang="ts">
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
</script>

<script lang="ts">
	import { titleSize } from '../fit.ts';
	import { CARD, GUTTER } from '../style.ts';
	import CardFrame from './CardFrame.svelte';

	/** A list page's link preview: its title and summary, then its first rows, ranked or by night. */
	let { title, summary, lead, rows, empty }: ListCardProps = $props();

	const size = $derived(titleSize(title, { width: CARD.width - 2 * GUTTER, lines: 1, max: 80, min: 48 }));
</script>

<CardFrame>
	<div style={`${styles.title} font-size: ${size}px; line-height: 1;`}>{title}</div>
	<div style={styles.summary}>{summary}</div>
	<div style={styles.rows}>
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
