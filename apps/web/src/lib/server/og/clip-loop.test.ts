import { execFile, spawnSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import ArtistCard from '#lib/og/cards/ArtistCard.svelte';
import MixCard from '#lib/og/cards/MixCard.svelte';
import PerformerCard from '#lib/og/cards/PerformerCard.svelte';
import PressKitCard from '#lib/og/cards/PressKitCard.svelte';
import SetCard from '#lib/og/cards/SetCard.svelte';
import SiteCard from '#lib/og/cards/SiteCard.svelte';
import SpaceCard from '#lib/og/cards/SpaceCard.svelte';
import {
	artists,
	avatar,
	charts,
	djs,
	listed,
	nextGig,
	party,
	performer,
	photo,
	set,
	shows,
	venue,
	waveform
} from '#lib/og/cards/fixtures.ts';
import { sampleReport } from '#lib/mix/sample.ts';
import { silentLogger } from '../logger';
import { type Clip, FPS, createClipStore } from './clips';
import { drawListLoop } from './list-loop';
import { drawLoop } from './loops';
import { drawMixClip } from './mix-clip';

/** Every kind of clip, as its fixtures draw it. */
const kinds = {
	mix: () =>
		drawMixClip(
			{
				title: 'Late Room',
				performer: 'Neon Tide',
				cover: avatar,
				tracks: sampleReport.plays.length,
				waveform: sampleReport.waveform
			},
			sampleReport
		),
	"performer card's loop": () => drawLoop(PerformerCard, { ...performer, nextGig, waveform }),
	"set card's loop": () => drawLoop(SetCard, set),
	"mix card's loop": () =>
		drawLoop(MixCard, {
			title: 'Late Room',
			performer: 'Neon Tide',
			cover: avatar,
			tracks: 31,
			waveform,
			line: '31 tracks'
		}),
	"site card's loop": () => drawLoop(SiteCard, { listed }),
	"venue card's loop": () => drawLoop(SpaceCard, venue),
	"party card's loop": () => drawLoop(SpaceCard, party),
	"artist card's loop": () =>
		drawLoop(ArtistCard, { name: 'Ferrule', djCount: 12, tracks: [{ title: 'Night Bus', supports: 9 }] }),
	"press kit card's loop": () => drawLoop(PressKitCard, { performer, headline: 'Rolling techno', photo }),
	'charts list loop': () => drawListLoop('charts', charts),
	'artists list loop': () => drawListLoop('artists', artists),
	'djs list loop': () => drawListLoop('djs', djs),
	'shows list loop': () => drawListLoop('shows', shows)
} satisfies Record<string, () => Promise<Clip>>;

/**
 * The most a clip may weigh, in bytes: what iMessage takes for a preview, and for a list page's loop, a fifth of
 * what a mix's comes to.
 */
const mostBytes = (kind: string) => (kind.endsWith(' list loop') ? 300_000 : 10_000_000);

/** The size frames are compared at: a quarter of the card's, so a stroke or two of motion counts for little. */
const [WIDTH, HEIGHT] = [300, 158];

/**
 * The most of the picture one frame may change from the one before, the first from the last as players loop: a new
 * line and a step of the sweep come to about 7%, and a clip falling back to its bare card about 12%.
 */
const MOST_CHANGED = 0.09;

/** How much a pixel's channel has to change to count, out of 255: past the encoder's own noise. */
const VISIBLE = 32;

let dir: string;

beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), 'og-clip-loop-'));
});

afterEach(async () => {
	await rm(dir, { recursive: true, force: true });
});

/** The share of the picture that changes visibly from `a` to `b`, two frames of WIDTH by HEIGHT in RGB. */
function changed(a: Uint8Array, b: Uint8Array) {
	let count = 0;

	for (let at = 0; at < a.length; at += 3) {
		if ([0, 1, 2].some((channel) => Math.abs(a[at + channel] - b[at + channel]) > VISIBLE)) count++;
	}

	return count / (WIDTH * HEIGHT);
}

// CI's runners have no ffmpeg; the Docker image's makes a clip in tests/docker.test.ts.
describe.skipIf(spawnSync('ffmpeg', ['-version']).status !== 0)('an encoded clip', () => {
	it.each(Object.entries(kinds))(
		'of a %s runs exactly as long as its frames, and loops from its last frame to its first without a jump',
		async (kind, draw) => {
			const clips = createClipStore({ dir, budget: 100_000_000, logger: silentLogger });
			const clip = await draw();
			await clips.warm('/clip.mp4', async () => clip);
			const { file, size: bytes } = (await clips.file('/clip.mp4'))!;

			expect(bytes).toBeLessThan(mostBytes(kind));

			const { stdout, stderr } = await promisify(execFile)(
				'ffmpeg',
				['-i', file, '-vf', `scale=${WIDTH}:${HEIGHT}:flags=area`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'],
				{ encoding: 'buffer', maxBuffer: 100_000_000 }
			);

			const size = WIDTH * HEIGHT * 3;
			const frames = Array.from({ length: stdout.length / size }, (_, k) => stdout.subarray(k * size, (k + 1) * size));
			const secs = clip.frames.reduce((sum, frame) => sum + frame.secs, 0);

			// No frame left over from the concat demuxer's last entry, which names the last picture twice.
			expect(frames).toHaveLength(Math.round(secs * FPS));
			expect(stderr.toString()).toContain(`Duration: 00:00:0${secs.toFixed(2)}`);

			const steps = frames.map((frame, k) => changed(frames.at(k - 1)!, frame));
			const jumps = steps.flatMap((step, k) => (step > MOST_CHANGED ? [{ frame: k, changed: step.toFixed(3) }] : []));

			expect(jumps).toEqual([]);
		},
		60_000
	);
});
