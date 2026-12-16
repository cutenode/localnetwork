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
 * A mix's clip: its card with a playhead sweeping the waveform while the line says what's playing, changing at each
 * play's start, then the card itself. `card` is what the card shows but its line.
 */
export async function drawMixClip(card: Omit<MixCardProps, 'line'>, report: MixReport): Promise<Clip> {
	const { durationSecs } = report.mix;
	const changes: { secs: number; line: string }[] = [];

	for (const { at, line } of nowPlaying(report)) {
		const secs = (at / durationSecs) * SWEEP_SECS;
		const last = changes.at(-1);

		if (last && secs - last.secs < SHORTEST_SECS) last.line = line;
		else changes.push({ secs, line });
	}

	// The first change shows from the start.
	const starts = changes.map(({ secs }, i) => (i ? secs : 0));
	const lines = [...changes.map(({ line }) => line), mixLine(durationSecs, report.plays.length)];
	const pngs = [];

	// One at a time: drawing is CPU on the event loop, as the cards' is.
	for (const line of lines) pngs.push(await renderCard(MixCard, { ...card, line }, CARD.width));

	return {
		frames: pngs.map((png, i) => ({
			png,
			secs: i < starts.length ? (starts[i + 1] ?? SWEEP_SECS) - starts[i] : HOLD_SECS
		})),
		sweep: MIX_SWEEP
	};
}
