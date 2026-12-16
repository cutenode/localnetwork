<script module lang="ts">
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
</script>

<script lang="ts">
	import { titleSize } from '../fit.ts';
	import { CARD, clamp, GUTTER, HEADING, ink, MONO, TITLE } from '../style.ts';
	import CardFrame from './CardFrame.svelte';

	/** A list page's link preview: its title and summary, then its first rows, ranked or by night. */
	let { title, summary, lead, rows, empty }: ListCardProps = $props();

	const size = $derived(titleSize(title, { width: CARD.width - 2 * GUTTER, lines: 1, max: 80, min: 48 }));

	const LEAD = { rank: `width: 56px; font-family: ${MONO}; font-size: 26px; color: ${ink.fgSubtle};`, night: `width: 230px; ${HEADING} font-size: 28px;` };
</script>

<CardFrame>
	<div style="display: flex; {TITLE} font-size: {size}px; line-height: 1;">{title}</div>
	<div style="{clamp(1)} margin-top: 14px; font-size: 30px; line-height: 1.3; color: {ink.fgSoft};">{summary}</div>
	<div style="display: flex; flex-direction: column; margin-top: 24px; border-top: 2px solid {ink.line};">
		{#each rows as row, i (i)}
			<div style="display: flex; align-items: center; position: relative; height: 56px; padding: 0 16px;">
				{#if row.share !== null}<div style="display: flex; position: absolute; left: 0; top: 8px; bottom: 8px; width: {Math.round(row.share * 100)}%; border-radius: 8px; background-color: {ink.raised};"></div>{/if}
				{#if lead}<span style="display: flex; flex-shrink: 0; position: relative; {LEAD[lead]} line-height: 1; white-space: nowrap;">{row.lead}</span>{/if}
				<span style="{clamp(1)} flex-shrink: 1; position: relative; font-size: 28px; color: {ink.fg};">{row.name}</span>
				{#if row.note}<span style="{clamp(1)} flex-shrink: 0; max-width: 360px; position: relative; margin-left: 16px; font-size: 24px; color: {ink.fgMuted};">{row.note}</span>{/if}
				{#if row.detail}<span style="flex-shrink: 0; position: relative; margin-left: auto; padding-left: 24px; font-family: {MONO}; font-size: 24px; color: {ink.fgMuted}; white-space: nowrap;">{row.detail}</span>{/if}
			</div>
		{:else}
			<div style="display: flex; padding-top: 18px; font-size: 28px; color: {ink.fgMuted};">{empty}</div>
		{/each}
	</div>
</CardFrame>
