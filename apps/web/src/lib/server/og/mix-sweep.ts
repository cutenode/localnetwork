import sharp from 'sharp';
import { render } from 'svelte/server';
import { MIX_WAVEFORM_HEIGHT } from '#lib/og/cards/MixCard.svelte';
import { type MixReport, playColor } from '#lib/mix/report.ts';
import { peak } from '#lib/mix/wave.ts';
import { CARD, GUTTER, ink } from '#lib/og/style.ts';
import Waveform from '#lib/ui/Waveform.svelte';
import { type Clip, FPS, SWEEP_SECS } from './clips';
import type { Png } from './render';

/** What CardFrame leaves under a card's content: its bottom padding (44), and its footer's margin (32) and height (40). */
const FOOTER = 116;

/** Where MixCard draws its waveform, which the clip scrolls under its playhead. */
const MIX_SWEEP = {
	x: GUTTER,
	y: CARD.height - FOOTER - MIX_WAVEFORM_HEIGHT,
	width: CARD.width - 2 * GUTTER,
	height: MIX_WAVEFORM_HEIGHT
};

/** How many of the sweep's widths the whole mix scrolls past: a third of it shows at once, 22 pixels further each frame. */
const WIDTHS = 3;

/** The scrolled waveform's width, in pixels. */
const STRIP = WIDTHS * MIX_SWEEP.width;

/** Pixels a column, as the card draws its waveform. */
const COLUMN = 2;

/** The playhead's width, in pixels. It stands at the middle of the sweep, over the moment each frame shows. */
const PLAYHEAD = 4;

/** How much of the waveform still ahead of the playhead shows, the card's canvas taking the rest. */
const AHEAD = 0.3;

/** What the sweep shows from `secs` into the clip on: the play of the report at index `play`, or none. */
export type SweepChange = { secs: number; play?: number };

/**
 * The whole mix's waveform as the sweep scrolls it, a column every COLUMN pixels, each the stretch of the mix it takes in
 * the clip (`changes`) and colored by it: a play's from its own track's overview, from where in the track it was
 * played, in the play's color (playColor, as the mix page draws it). A play whose track has no overview takes the mix's
 * waveform there instead, as the card draws it, and so does a stretch with no play, in the card's muted ink.
 */
function stripColumns(report: MixReport, changes: SweepChange[]) {
	const { durationSecs } = report.mix;
	const { low } = report.waveform;
	const n = STRIP / COLUMN;
	const heights: number[] = [];
	const colors: string[] = [];

	for (let c = 0; c < n; c++) {
		const [from, to] = [c, c + 1].map((k) => (k / n) * durationSecs);
		const at = ((c + 0.5) / n) * SWEEP_SECS;
		const index = changes.findLast((change) => change.secs <= at)?.play;
		const play = index === undefined ? undefined : report.plays[index];
		const overview = play?.track.overview?.heights ?? [];
		const total = play?.track.durationSecs ?? 0;

		if (play && overview.length && total > 0) {
			// Where in the track the mix is at `t`, as a column of its overview.
			const column = (t: number) =>
				Math.min(
					Math.max(((play.trackStart + (t - play.start) * play.tempo) / total) * overview.length, 0),
					overview.length - 1
				);

			heights.push(peak(overview, column(from), column(to)));
		} else {
			// With no columns at all, the peak is -Infinity, which Waveform draws as nothing.
			heights.push(peak(low, (from / durationSecs) * low.length, (to / durationSecs) * low.length));
		}

		colors.push(index === undefined ? ink.fgSubtle : playColor(index));
	}

	return { heights, colors };
}

/**
 * The sweep of a mix's clip (Clip's `sweep`): the report's waveform (stripColumns) scrolling right to left under a
 * playhead that stands still, one picture a frame over SWEEP_SECS, round and back to where it started. What's still
 * ahead of the playhead is dimmed.
 */
export async function drawMixSweep(report: MixReport, changes: SweepChange[]): Promise<Clip['sweep']> {
	const { width, height } = MIX_SWEEP;
	const head = width / 2;
	const count = SWEEP_SECS * FPS;

	const svg = render(Waveform, {
		props: { ...stripColumns(report, changes), width: STRIP, height, xmlns: 'http://www.w3.org/2000/svg' }
	}).body;

	const strip = await sharp(Buffer.from(svg)).ensureAlpha().raw().toBuffer();
	const fg = [1, 3, 5].map((at) => Number.parseInt(ink.fg.slice(at, at + 2), 16));

	const frames = Array.from({ length: count }, async (_, k): Promise<Png> => {
		const frame = Buffer.alloc(width * height * 4);
		// The strip's pixel under the frame's left edge: its start is under the playhead at first. The strip wraps around,
		// its end running into its start, so the frame after the last would be the first again and the clip loops.
		const left = (Math.round((k * STRIP) / count) - head + STRIP) % STRIP;
		const before = Math.min(width, STRIP - left);

		for (let y = 0; y < height; y++) {
			const row = y * width;
			strip.copy(frame, row * 4, (y * STRIP + left) * 4, (y * STRIP + left + before) * 4);
			strip.copy(frame, (row + before) * 4, y * STRIP * 4, (y * STRIP + width - before) * 4);

			for (let x = head; x < width; x++) frame[(row + x) * 4 + 3] *= AHEAD;

			for (let x = head - PLAYHEAD / 2; x < head + PLAYHEAD / 2; x++) frame.set([...fg, 255], (row + x) * 4);
		}

		return new Uint8Array(
			await sharp(frame, { raw: { width, height, channels: 4 } })
				.png()
				.toBuffer()
		);
	});

	return { x: MIX_SWEEP.x, y: MIX_SWEEP.y, frames: await Promise.all(frames) };
}
