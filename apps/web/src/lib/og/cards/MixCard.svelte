<script module lang="ts">
	import type { CardColors } from '#lib/types.ts';
	import { pluralize } from '#lib/format.ts';
	import { clock } from '#lib/mix/report.ts';
	import type { Swatch } from '@localnetwork/ui/contrast.ts';
	import { INK } from '#lib/cover/render.ts';
	import { type Backdrop, COLS, lookOf, type Paint, ramp, ROWS } from '../pixels.ts';
	import type { CardBands } from './CardWaveform.svelte';

	/**
	 * What a mix's card shows. `cover` is a data URL the server made, or null for the performer's monogram. `line` is the
	 * one under the performer: mixLine on the card, what's playing in its clip (server/og/mix-clip.ts). `swatch` sets the
	 * line on the playing track's color in a clip's frame. `tracks` is how many it plays, a groove each on its record.
	 */
	export type MixCardProps = {
		title: string;
		performer: string;
		line: string;
		cover: string | null;
		tracks: number;
		waveform: CardBands;
		swatch?: Swatch;
		/** Its owner's card colors, or null for the ones its name gives (lookOf). */
		colors?: CardColors | null;
	};

	/** The card's line: how long the mix runs and how many tracks it plays. */
	export const mixLine = (durationSecs: number, tracks: number) => `${clock(durationSecs)} · ${pluralize(tracks, 'track')}`;

	/** How tall the waveform is drawn, which the clip scrolls under its playhead. */
	export const MIX_WAVEFORM_HEIGHT = 112;

	/** The record's radius and middle, in squares: off the card's top right, its foot cut off above the waveform the clip sweeps. */
	const [R, CX, CY] = [40, COLS - 12, 22];

	/** The most grooves the record is cut with, past which they'd be too thin to tell apart. */
	const GROOVES = 12;

	/**
	 * A mix's backdrop: a record, its label in the title's first color, a groove of the second for each of its tracks
	 * with a dark gap between them, and a light catching it on two sides. It fades out under the words on its left. In its
	 * loop the record turns once (30 rpm), its label in two halves and three glints in its grooves going round with it.
	 */
	function backdrop(title: string, own: CardColors | null, tracks: number): Backdrop {
		const { ground, colors } = lookOf(title, own);
		const grooves = Math.max(1, Math.min(tracks, GROOVES));

		/** The record, with its label and grooves drawn by `label` and `groove` from the angle round its middle. */
		const record =
			(label: (angle: number) => string, groove: (angle: number) => string): Paint =>
			(x, y) => {
				const r = Math.hypot(x - CX, y - CY) / R;

				if (r > 1 || r < 0.05 || y >= ROWS - 26) return null;
				const fade = 0.1 + 0.9 * ramp(x, COLS * 0.6, COLS * 0.9);
				const angle = Math.atan2(y - CY, x - CX);

				if (r < 0.3) return r < 0.27 ? [label(angle), 0.7 * fade] : null;
				const at = ((r - 0.33) / 0.67) * grooves;
				const ring = Math.hypot(x - CX, y - CY);

				if (at < 0 || at % 1 > 0.88 || ring % 2 > 1) return null;

				return [groove(angle), fade];
			};

		const paint = record(
			() => colors[0],
			(angle) => (Math.abs(Math.cos(angle - 0.7)) ** 8 > 0.5 ? INK : colors[1])
		);

		const loop = (t: number) => {
			const turn = 2 * Math.PI * t;

			return record(
				(angle) => (Math.sin(angle - turn) < 0 ? colors[0] : colors[2]),
				(angle) => (Math.cos(3 * (angle - turn)) > 0.9 ? INK : colors[1])
			);
		};

		return { paint, ground, loop };
	}
</script>

<script lang="ts">
	import { titleSize } from '../fit.ts';
	import { CARD, clamp, GUTTER, ink, MONO, TITLE } from '../style.ts';
	import Artwork from './Artwork.svelte';
	import CardFrame from './CardFrame.svelte';
	import CardWaveform from './CardWaveform.svelte';
	import PixelField from './PixelField.svelte';

	/** A mix's link preview: its cover, title and performer, its line, and its waveform, over its record. */
	let { title, performer, line, cover, tracks, waveform, swatch, colors = null }: MixCardProps = $props();

	// No wider than the line's room (mix-clip.ts's LINE_ROOM) with its padding, and on one line whatever the font.
	const lineStyle = $derived(
		swatch
			? `white-space: nowrap; padding: 0 8px; border-radius: 6px; background-color: ${swatch.background}; color: ${swatch.ink};`
			: `color: ${ink.fgMuted};`
	);

	const COVER = 300;

	const GAP = 52;

	const size = $derived(titleSize(title, { width: CARD.width - 2 * GUTTER - COVER - GAP, lines: 2, max: 72, min: 40 }));

	const look = $derived(backdrop(title, colors, tracks));

</script>

<CardFrame>
	{#snippet background()}<PixelField {...look} />{/snippet}
	<div style="display: flex; align-items: center;">
		<Artwork src={cover} name={performer} size={COVER} />
		<div style={`display: flex; flex-direction: column; flex-grow: 1; flex-shrink: 1; min-width: 0; margin-left: ${GAP}px;`}>
			<div style={`${clamp(2)} ${TITLE} font-size: ${size}px; line-height: 1.02; align-self: flex-start; max-width: 100%;`}>{title}</div>
			<div style={`${clamp(1)} margin-top: 14px; font-size: 34px; color: ${ink.fgSoft}; align-self: flex-start; max-width: 100%;`}>{performer}</div>
			<div style={`display: flex; margin-top: 22px; font-family: ${MONO}; font-size: 26px; align-self: flex-start; max-width: 100%; ${lineStyle}`}>{line}</div>
		</div>
	</div>
	<CardWaveform {waveform} height={MIX_WAVEFORM_HEIGHT} />
</CardFrame>
