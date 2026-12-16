<script module lang="ts">
	/** What the site's card shows of the directory: how many DJs it lists and in how many cities, or null without them. */
	export type SiteCardProps = { listed: { djs: number; cities: number } | null };
</script>

<script lang="ts">
	import headline from '#lib/headline.json' with { type: 'json' };
	import { pluralize } from '#lib/format.ts';
	import { titleSize } from '../fit.ts';
	import { CARD, GUTTER, HEADING, ink, TITLE } from '../style.ts';
	import CardFrame from './CardFrame.svelte';

	/**
	 * The link preview of the site's own pages: the homepage's headline, as the server renders it, its lede, and how many
	 * DJs are listed so far, as Who it's for says.
	 */
	let { listed }: SiteCardProps = $props();

	const words = `${headline.verbs[0]} your ${headline.nouns[0]}.`;

	const size = titleSize(words, { width: CARD.width - 2 * GUTTER, lines: 1, max: 136, min: 72 });
</script>

<CardFrame>
	<div style="display: flex; flex-direction: column; justify-content: center; flex-grow: 1;">
		<div style="display: flex; {TITLE} font-size: {size}px; line-height: 1;">{words}</div>
		<div style="display: flex; max-width: 900px; margin-top: 28px; font-size: 36px; line-height: 1.35; color: {ink.fgMuted};">Promoters find DJs by sound, distance and budget. DJs keep a profile they own.</div>
		{#if listed?.djs}<div style="display: flex; margin-top: 32px; {HEADING} font-size: 32px; line-height: 1; color: {ink.fgSoft};">{pluralize(listed.djs, 'DJ')} in {pluralize(listed.cities, 'city', 'cities')} so far</div>{/if}
	</div>
</CardFrame>
