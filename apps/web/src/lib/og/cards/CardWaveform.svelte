<script module lang="ts">
	import type { MixReport } from '#lib/mix/report.ts';

	/** A mix's waveform as a card draws it: its three bands, without the time each column spans. */
	export type CardBands = Omit<MixReport['waveform'], 'secondsPerColumn'>;

	/** About two pixels a column across the card: more is detail a preview can't show, and a heavier SVG to draw. */
	const COLUMNS = 528;

	/** `values` in at most `n` columns, each the loudest of the ones it takes, so peaks survive. */
	function resample(values: number[], n: number): number[] {
		if (values.length <= n) return values;

		return Array.from({ length: n }, (_, i) =>
			Math.max(...values.slice(Math.floor((i * values.length) / n), Math.floor(((i + 1) * values.length) / n)))
		);
	}
</script>

<script lang="ts">
	import { colors } from '#lib/mix/report.ts';
	import Waveform from '#lib/ui/Waveform.svelte';
	import { CARD, GUTTER } from '../style.ts';

	/** A mix's waveform across the card at the foot of its content, `height` pixels tall, or nothing when it has no columns. */
	let { waveform, height }: { waveform: CardBands; height: number } = $props();

	const WIDTH = CARD.width - 2 * GUTTER;

	const bands = $derived({
		low: resample(waveform.low, COLUMNS),
		mid: resample(waveform.mid, COLUMNS),
		high: resample(waveform.high, COLUMNS)
	});
</script>

{#if bands.low.length}
	<div style={`display: flex; width: ${WIDTH}px; height: ${height}px; margin-top: auto;`}>
		<Waveform {bands} palette={colors.bands} width={WIDTH} {height} />
	</div>
{/if}
