<script module lang="ts">
	import { pluralize } from '#lib/format.ts';
	import { clock } from '#lib/mix/report.ts';
	import type { Swatch } from '#lib/ui/contrast.ts';
	import type { CardBands } from './CardWaveform.svelte';

	/**
	 * What a mix's card shows. `cover` is a data URL the server made, or null for the performer's monogram. `line` is the
	 * one under the performer: mixLine on the card, what's playing in its clip (server/og/mix-clip.ts). `swatch` sets the
	 * line on the playing track's color in a clip's frame.
	 */
	export type MixCardProps = {
		title: string;
		performer: string;
		line: string;
		cover: string | null;
		waveform: CardBands;
		swatch?: Swatch;
	};

	/** The card's line: how long the mix runs and how many tracks it plays. */
	export const mixLine = (durationSecs: number, tracks: number) => `${clock(durationSecs)} · ${pluralize(tracks, 'track')}`;

	/** How tall the waveform is drawn, which the clip scrolls under its playhead. */
	export const MIX_WAVEFORM_HEIGHT = 112;
</script>

<script lang="ts">
	import { titleSize } from '../fit.ts';
	import { CARD, clamp, GUTTER, ink, MONO, TITLE } from '../style.ts';
	import Artwork from './Artwork.svelte';
	import CardFrame from './CardFrame.svelte';
	import CardWaveform from './CardWaveform.svelte';

	/** A mix's link preview: its cover, title and performer, its line, and its waveform. */
	let { title, performer, line, cover, waveform, swatch }: MixCardProps = $props();

	// No wider than the line's room (mix-clip.ts's LINE_ROOM) with its padding, and on one line whatever the font.
	const lineStyle = $derived(
		swatch
			? `align-self: flex-start; white-space: nowrap; padding: 0 8px; border-radius: 6px; background-color: ${swatch.background}; color: ${swatch.ink};`
			: `color: ${ink.fgMuted};`
	);

	const COVER = 300;

	const GAP = 52;

	const size = $derived(titleSize(title, { width: CARD.width - 2 * GUTTER - COVER - GAP, lines: 2, max: 72, min: 40 }));
</script>

<CardFrame>
	<div style="display: flex; align-items: center;">
		<Artwork src={cover} name={performer} size={COVER} />
		<div style={`display: flex; flex-direction: column; flex-grow: 1; flex-shrink: 1; min-width: 0; margin-left: ${GAP}px;`}>
			<div style={`${clamp(2)} ${TITLE} font-size: ${size}px; line-height: 1.02;`}>{title}</div>
			<div style={`${clamp(1)} margin-top: 14px; font-size: 34px; color: ${ink.fgSoft};`}>{performer}</div>
			<div style={`display: flex; margin-top: 22px; font-family: ${MONO}; font-size: 26px; ${lineStyle}`}>{line}</div>
		</div>
	</div>
	<CardWaveform {waveform} height={MIX_WAVEFORM_HEIGHT} />
</CardFrame>
