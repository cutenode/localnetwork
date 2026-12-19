<script module lang="ts">
	import type { MixReport } from '#lib/mix/report.ts';

	/** What a mix's card shows. `cover` is a data URL the server made, or null for the performer's monogram. */
	export type MixCardProps = {
		title: string;
		performer: string;
		durationSecs: number;
		tracks: number;
		cover: string | null;
		waveform: Omit<MixReport['waveform'], 'secondsPerColumn'>;
	};

	/** About two pixels a column across the card: more is detail a preview can't show, and a heavier SVG to draw. */
	const COLUMNS = 528;

	/** `values` in at most `n` columns, each the loudest of the ones it takes, so peaks survive. */
	export function resample(values: number[], n: number): number[] {
		if (values.length <= n) return values;

		return Array.from({ length: n }, (_, i) =>
			Math.max(...values.slice(Math.floor((i * values.length) / n), Math.floor(((i + 1) * values.length) / n)))
		);
	}
</script>

<script lang="ts">
	import { clock, colors } from '#lib/mix/report.ts';
	import { pluralize } from '#lib/format.ts';
	import Waveform from '#lib/ui/Waveform.svelte';
	import { titleSize } from '../fit.ts';
	import { CARD, clamp, GUTTER, ink, MONO, TITLE } from '../style.ts';
	import Artwork from './Artwork.svelte';
	import CardFrame from './CardFrame.svelte';

	/** A mix's link preview: its cover, title and performer, how long it runs and how many tracks, and its waveform. */
	let { title, performer, durationSecs, tracks, cover, waveform }: MixCardProps = $props();

	const COVER = 300;

	const GAP = 52;

	const size = $derived(titleSize(title, { width: CARD.width - 2 * GUTTER - COVER - GAP, lines: 2, max: 72, min: 40 }));

	const bands = $derived({
		low: resample(waveform.low, COLUMNS),
		mid: resample(waveform.mid, COLUMNS),
		high: resample(waveform.high, COLUMNS)
	});
</script>

<CardFrame>
	<div style="display: flex; align-items: center;">
		<Artwork src={cover} name={performer} size={COVER} />
		<div style="display: flex; flex-direction: column; flex-grow: 1; flex-shrink: 1; min-width: 0; margin-left: {GAP}px;">
			<div style="{clamp(2)} {TITLE} font-size: {size}px; line-height: 1.02;">{title}</div>
			<div style="{clamp(1)} margin-top: 14px; font-size: 34px; color: {ink.fgSoft};">{performer}</div>
			<div style="display: flex; margin-top: 22px; font-family: {MONO}; font-size: 26px; color: {ink.fgMuted};">{clock(durationSecs)} · {pluralize(tracks, 'track')}</div>
		</div>
	</div>
	{#if bands.low.length}
		<div style="display: flex; width: {CARD.width - 2 * GUTTER}px; height: 112px; margin-top: auto;">
			<Waveform {bands} palette={colors.bands} width={CARD.width - 2 * GUTTER} height={112} />
		</div>
	{/if}
</CardFrame>
