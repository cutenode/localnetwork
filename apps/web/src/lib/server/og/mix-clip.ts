import MixCard, { MIX_WAVEFORM_HEIGHT, type MixCardProps, mixLine } from '#lib/og/cards/MixCard.svelte';
import { type MixReport, tracklist } from '#lib/mix/report.ts';
import { CARD, GUTTER } from '#lib/og/style.ts';
import { type Clip, SWEEP_SECS } from './clips';
import { renderCard } from './render';

/** How long the clip holds on the card's own frame at its end, in seconds. */
const HOLD_SECS = 1;

/**
 * The shortest a now-playing line shows, in seconds: a change any sooner after the last takes its place, so a long
 * tracklist can't make hundreds of frames, and a play right after a short stretch nothing matched still shows.
 */
const SHORTEST_SECS = 1 / 6;

/** What CardFrame leaves under a card's content: its bottom padding (44), and its footer's margin (32) and height (40). */
const FOOTER = 116;

/** Where MixCard draws its waveform, which the playhead sweeps. */
export const MIX_SWEEP = {
	x: GUTTER,
	y: CARD.height - FOOTER - MIX_WAVEFORM_HEIGHT,
	width: CARD.width - 2 * GUTTER,
	height: MIX_WAVEFORM_HEIGHT
};

/** About as many monospaced characters as the card's line has room for; CJK takes two. */
const LINE_ROOM = 44;

/** `text` cut with an ellipsis to fit the card's line. */
function fit(text: string): string {
	let room = LINE_ROOM;
	let kept = '';

	for (const char of text) {
		room -= /[⺀-ￜ]/u.test(char) ? 2 : 1;

		if (room < 1) return `${kept.trimEnd()}…`;
		kept += char;
	}

	return kept;
}

/**
 * What the clip's line says at each change in `report`, by its time in the mix: a play's tempo and key, then its title
 * and artist, or that a stretch matched nothing in the library, as the mix page says.
 */
export const nowPlaying = (report: MixReport) =>
	tracklist(report).map((item) => {
		if (item.kind === 'gap') return { at: item.start, line: 'Not in the library' };
		const { play } = item;
		const { title, artist } = play.track;
		const bpm = play.playedBpm && `${Math.round(play.playedBpm)} BPM`;
		const track = artist ? `${title}, ${artist}` : title;

		return { at: play.start, line: fit([bpm, play.playedKey ?? play.key, track].filter(Boolean).join(' · ')) };
	});

/**
 * What a mix's clip shows, in turn, and for how long: the line at each change of what's playing over the sweep, then
 * the card's own line. A report is its DJ's own, so its times aren't trusted to fit: a change before the start shows
 * from it, and one at or past the end, or at no time at all, is dropped. It always runs SWEEP_SECS and HOLD_SECS, in at
 * most a frame every SHORTEST_SECS.
 */
export function clipTimeline(report: MixReport): { line: string; secs: number }[] {
	const { durationSecs } = report.mix;
	const changes: { at: number; line: string }[] = [];

	for (const { at, line } of nowPlaying(report)) {
		const share = Math.max(at / durationSecs, 0);
		const last = changes.at(-1);

		if (!(share < 1)) continue;
		const secs = share * SWEEP_SECS;

		if (last && secs - last.at < SHORTEST_SECS) last.line = line;
		else changes.push({ at: secs, line });
	}

	const card = mixLine(durationSecs, report.plays.length);
	// With nothing found, the card's own line shows over the sweep too.
	const shown = changes.length ? changes : [{ at: 0, line: card }];

	return [
		// The first change shows from the start.
		...shown.map(({ line }, i) => ({ line, secs: (shown[i + 1]?.at ?? SWEEP_SECS) - (i ? shown[i].at : 0) })),
		{ line: card, secs: HOLD_SECS }
	];
}

/**
 * A mix's clip: its card with a playhead sweeping the waveform while the line says what's playing (clipTimeline), then
 * the card itself. `card` is what the card shows but its line.
 */
export async function drawMixClip(card: Omit<MixCardProps, 'line'>, report: MixReport): Promise<Clip> {
	const frames = [];

	// One at a time: drawing is CPU on the event loop, as the cards' is.
	for (const { line, secs } of clipTimeline(report)) {
		frames.push({ png: await renderCard(MixCard, { ...card, line }, CARD.width), secs });
	}

	return { frames, sweep: MIX_SWEEP };
}
