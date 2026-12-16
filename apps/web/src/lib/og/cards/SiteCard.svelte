<script module lang="ts">
	import headline from '#lib/headline.json' with { type: 'json' };
	import { titleSize } from '../fit.ts';
	import { CARD, GUTTER, HEADING, ink, TITLE } from '../style.ts';

	/** What the site's card shows of the directory: how many DJs it lists and in how many cities, or null without them. */
	export type SiteCardProps = { listed: { djs: number; cities: number } | null };

	/** The homepage's headline, as the server renders it. */
	const words = `${headline.verbs[0]} your ${headline.nouns[0]}.`;

	/**
	 * Each part's style, built once from the theme's values, since none of it changes with the props. Written into the
	 * markup, each value would be checked for null on every draw.
	 */
	const styles = {
		words: `display: flex; ${TITLE} font-size: ${titleSize(words, { width: CARD.width - 2 * GUTTER, lines: 1, max: 136, min: 72 })}px; line-height: 1;`,
		lede: `display: flex; max-width: 900px; margin-top: 28px; font-size: 36px; line-height: 1.35; color: ${ink.fgMuted};`,
		listed: `display: flex; margin-top: 32px; ${HEADING} font-size: 32px; line-height: 1; color: ${ink.fgSoft};`
	};
</script>

<script lang="ts">
	import { pluralize } from '#lib/format.ts';
	import CardFrame from './CardFrame.svelte';

	/**
	 * The link preview of the site's own pages: the homepage's headline, its lede, and how many DJs are listed so far, as
	 * Who it's for says.
	 */
	let { listed }: SiteCardProps = $props();

	const sofar = $derived(
		listed?.djs ? `${pluralize(listed.djs, 'DJ')} in ${pluralize(listed.cities, 'city', 'cities')} so far` : null
	);
</script>

<CardFrame>
	<div style="display: flex; flex-direction: column; justify-content: center; flex-grow: 1;">
		<div style={styles.words}>{words}</div>
		<div style={styles.lede}>Promoters find DJs by sound, distance and budget. DJs keep a profile they own.</div>
		{#if sofar}<div style={styles.listed}>{sofar}</div>{/if}
	</div>
</CardFrame>
