import MixCard, { type MixCardProps, mixLine } from '#lib/og/cards/MixCard.svelte';
import { type MixReport, playColor, tracklist } from '#lib/mix/report.ts';
import { CARD } from '#lib/og/style.ts';
import { onColour } from '@localnetwork/ui/contrast.ts';
import { type Clip, SWEEP_SECS } from './clips';
import { backdropFrames } from './loops';
import { drawMixSweep } from './mix-sweep';
import { drawCard, layoutLayers } from './render';

/**
 * The shortest a now-playing line shows, in seconds: a change any sooner after the last takes its place, so a long
 * tracklist can't make hundreds of frames, and a play right after a short stretch nothing matched still shows.
 */
const SHORTEST_SECS = 1 / 6;

/** About as many monospaced characters as the card's line has room for; CJK takes two. */
const LINE_ROOM = 44;

/** A card with no waveform: the sweep is drawn over where it goes. */
const NO_WAVEFORM = { low: [], mid: [], high: [] };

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
 * and artist, with its index in the report's plays, or that a stretch matched nothing in the library, as the mix page
 * says.
 */
export const nowPlaying = (report: MixReport): { at: number; line: string; play?: number }[] =>
	tracklist(report).map((item) => {
		if (item.kind === 'gap') return { at: item.start, line: 'Not in the library' };
		const { play, index } = item;
		const { title, artist } = play.track;
		const bpm = play.playedBpm && `${Math.round(play.playedBpm)} BPM`;
		const track = artist ? `${title}, ${artist}` : title;

		return {
			at: play.start,
			line: fit([bpm, play.playedKey ?? play.key, track].filter(Boolean).join(' · ')),
			play: index
		};
	});

/**
 * What a mix's clip shows, in turn, and for how long: the line at each change of what's playing over the sweep, with
 * the play it names, or the card's own line when nothing was found. A report is its DJ's own, so its times aren't
 * trusted to fit: a change before the start shows from it, and one at or past the end, or at no time at all, is
 * dropped. It always runs SWEEP_SECS, in at most a frame every SHORTEST_SECS.
 */
export function clipTimeline(report: MixReport): { line: string; secs: number; play?: number }[] {
	const { durationSecs } = report.mix;
	const changes: { at: number; line: string; play?: number }[] = [];

	for (const change of nowPlaying(report)) {
		const share = Math.max(change.at / durationSecs, 0);
		const last = changes.at(-1);

		if (!(share < 1)) continue;
		const at = share * SWEEP_SECS;

		if (last && at - last.at < SHORTEST_SECS) changes[changes.length - 1] = { ...change, at: last.at };
		else changes.push({ ...change, at });
	}

	const shown = changes.length ? changes : [{ at: 0, line: mixLine(durationSecs, report.plays.length) }];

	// The first change shows from the start.
	return shown.map(({ at: _at, ...change }, i) => ({
		...change,
		secs: (shown[i + 1]?.at ?? SWEEP_SECS) - (i ? shown[i].at : 0)
	}));
}

/**
 * A mix's clip: its card with its waveform scrolling under a playhead (drawMixSweep) while the line says what's playing
 * (clipTimeline), set on the playing track's color, over its record turning (backdropFrames), which keeps clear of every
 * line. The sweep and the record come round to where they started as the clip ends, so the clip loops. `card` is what
 * the card shows but its line.
 */
export async function drawMixClip(card: Omit<MixCardProps, 'line'>, report: MixReport): Promise<Required<Clip>> {
	const frames = [];
	const laid = [];
	const changes = [];
	let at = 0;

	// One at a time: drawing is CPU on the event loop, as the cards' is.
	for (const { line, play, secs } of clipTimeline(report)) {
		const swatch = play === undefined ? {} : { swatch: onColour(playColor(play)) };
		const layers = await layoutLayers(MixCard, { ...card, line, waveform: NO_WAVEFORM, ...swatch });
		frames.push({ png: await drawCard(layers.words, CARD.width), secs });
		laid.push(layers);
		changes.push({ secs: at, play });
		at += secs;
	}

	return {
		frames,
		// A frame's line changes only its words: its record is the same in all of them.
		backdrop: await backdropFrames(
			laid[0].field,
			laid.flatMap((layers) => layers.clear)
		),
		sweep: await drawMixSweep(report, changes)
	};
}
