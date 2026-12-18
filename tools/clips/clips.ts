// The tool pages' share clips: a few seconds of the TUI from an asciicast recording of it, drawn by agg and encoded
// by ffmpeg into apps/web/src/lib/tools/clips/<name>.mp4, which the page names in og:video. They're committed, since
// neither tool is in CI or the web image, and stamps.json says what each was made from, so a test finds a clip that a
// changed recording or encoding left behind. `node tools/clips/cli.ts` (tools/regen/tool-clips.sh) makes them again.
import { createHash } from 'node:crypto';
// How every share clip is encoded, so they all play wherever link previews play video: H.264 High in yuv420p with the
// index first (`+faststart`, so a player starts before the end arrives), no audio track, at the cards' size, 24 fps,
// about 1 Mbps. JSON, so a tool can read it without the web app's generated tsconfig.
import CLIP_ENCODE from '../../apps/web/src/lib/og/clip-encode.json' with { type: 'json' };

export const CLIPS_DIR = 'apps/web/src/lib/tools/clips';

export const STAMPS = `${CLIPS_DIR}/stamps.json`;

/**
 * Each clip by name, from the recording it plays. locallibrary's is the player full screen on a track from a copy of a
 * real drive: `asciinema rec -f asciicast-v2 --window-size 96x20 -c 'locallibrary tui <copy>'`, with
 * LOCALLIBRARY_AUDIO=silent, LOCALLIBRARY_ART=halfblocks and LOCALLIBRARY_THEME=dark. What it drew before the track
 * played is folded into the first event, and the header keeps only the size and the stories' dark theme.
 */
export const CLIPS = {
	locallibrary: 'tools/clips/locallibrary.cast'
} satisfies Record<string, string>;

/** The space around the capture, so it doesn't touch the frame's edges. */
const MARGIN = 48;

/** About how wide a cell is for each pixel of agg's font size, in its monospace fonts. */
const CELL_WIDTH = 0.6;

/** How tall a cell is for each pixel of agg's font size: its default line height. */
const CELL_HEIGHT = 1.4;

const WIDTH = CLIP_ENCODE.width - 2 * MARGIN;

const HEIGHT = CLIP_ENCODE.height - 2 * MARGIN;

type Header = { width: number; height: number; theme: { bg: string } };

type Event = [time: number, kind: string, data: string];

/** A time in a capture, to the millisecond: its steps are sums of floats (1.2000000000000002). */
const ms = (seconds: number) => Math.round(seconds * 1000) / 1000;

/**
 * What a clip needs from its capture: its size in cells, its background, and the gap between its last two frames,
 * which the last frame is held for so the capture loops in step.
 */
export function castOf(text: string) {
	const [header, ...events] = text.trim().split('\n');
	// SAFETY: an asciicast v2 file is a JSON header line, then one JSON [time, kind, data] line per event.
	const { width, height, theme } = JSON.parse(header) as Header;
	// SAFETY: as the header's.
	const times = events.map((line) => (JSON.parse(line) as Event)[0]);

	if (times.length < 2) throw new Error('A clip needs a capture that moves, with two frames or more');
	const step = ms(times[times.length - 1] - times[times.length - 2]);

	return { cols: width, rows: height, bg: theme.bg, step, length: ms(times[times.length - 1] + step) };
}

type Cast = ReturnType<typeof castOf>;

/** agg's arguments, drawing `cast` into the GIF `gif` with its cells about as big as the clip's frame allows. */
export const aggArgs = ({ cols, rows, step }: Cast, cast: string, gif: string) => [
	'--quiet',
	'--font-size',
	`${Math.floor(Math.min(WIDTH / cols / CELL_WIDTH, HEIGHT / rows / CELL_HEIGHT))}`,
	'--last-frame-duration',
	`${step}`,
	cast,
	gif
];

/**
 * ffmpeg's arguments, scaling the GIF to fit the frame less its margins, centering it on the capture's background and
 * encoding it. One thread, since x264's rate control with several gives different bytes each run.
 */
export const ffmpegArgs = ({ bg, length }: Cast, gif: string, mp4: string) => [
	'-v',
	'error',
	'-y',
	'-i',
	gif,
	'-vf',
	`scale=w=${WIDTH}:h=${HEIGHT}:force_original_aspect_ratio=decrease:force_divisible_by=2:flags=lanczos,pad=${CLIP_ENCODE.width}:${CLIP_ENCODE.height}:(ow-iw)/2:(oh-ih)/2:color=${bg}`,
	'-t',
	`${length}`,
	...CLIP_ENCODE.args,
	'-threads',
	'1',
	// No version strings or metadata, so a rerun gives the same bytes.
	'-fflags',
	'+bitexact',
	'-map_metadata',
	'-1',
	mp4
];

/** What a clip is made from, its capture and the commands that draw and encode it, as a hash. */
export function stampOf(text: string): string {
	const cast = castOf(text);

	return createHash('sha256')
		.update(JSON.stringify([text, aggArgs(cast, 'cast', 'gif'), ffmpegArgs(cast, 'gif', 'mp4')]))
		.digest('hex');
}
