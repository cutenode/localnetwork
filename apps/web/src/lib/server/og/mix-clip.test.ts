import sharp from 'sharp';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import MixCard, { type MixCardProps, mixLine } from '#lib/og/cards/MixCard.svelte';
import { avatar } from '#lib/og/cards/fixtures.ts';
import { type MixPlay, type MixReport, playColor } from '#lib/mix/report.ts';
import { sampleReport } from '#lib/mix/sample.ts';
import { lookOf } from '#lib/og/pixels.ts';
import { CARD, ink } from '#lib/og/style.ts';
import { onColour } from '@localnetwork/ui/contrast.ts';
import { backdropUnderFrames, fieldLayers } from '#lib/server/testing/backdrops.ts';
import { clipTimeline, drawMixClip, nowPlaying } from './mix-clip';
import { drawCard, layoutLayers, renderCard } from './render';

const card = { title: 'Late Room', performer: 'Neon Tide', cover: avatar, tracks: 31, waveform: sampleReport.waveform };

/** The sample's first play as `track` says, starting at `start`. */
const play = (start: number, track: Partial<MixPlay['track']> = {}, rest: Partial<MixPlay> = {}): MixPlay => {
	const [first] = sampleReport.plays;

	return { ...first, ...rest, start, end: start + 10, track: { ...first.track, ...track } };
};

const report = (plays: MixPlay[], unidentified: MixReport['unidentified'] = []): MixReport => ({
	...sampleReport,
	plays,
	unidentified
});

describe("a mix clip's line", () => {
	it("says each play's tempo, key, title and artist, and where nothing in the library matched, in mix order", () => {
		expect(nowPlaying(sampleReport)).toEqual([
			{ at: 0, line: '126 BPM · 8A · Night Bus, Ferrule', play: 0 },
			{ at: 300, line: '126 BPM · 8A · Signal Path, Mira Okonkwo', play: 1 },
			{ at: 610, line: '126 BPM · 9A · Halogen, Two Rooms', play: 2 },
			{ at: 980, line: 'Not in the library' },
			// About as much as the card's line has room for.
			{ at: 1020, line: '126 BPM · 10A · Low Tide (Dub), Ferrule, Av…', play: 3 },
			{ at: 1360, line: '126 BPM · 3B · Static Bloom, Kestrel Unit', play: 4 }
		]);
	});

	it('leaves out what a play lacks, takes the key it was played in, and cuts a long one to fit', () => {
		const plays = [
			play(0, { artist: undefined }, { playedBpm: undefined, playedKey: undefined, key: undefined }),
			play(10, {}, { playedKey: '11B' }),
			play(20, { title: 'A title long enough that it runs past the edge of the card', artist: undefined }),
			play(30, { title: '夜のバス、終電のあとで', artist: '東京の誰か' })
		];

		expect(nowPlaying(report(plays)).map(({ line }) => line)).toEqual([
			'Night Bus',
			'126 BPM · 11B · Night Bus, Ferrule',
			'126 BPM · 8A · A title long enough that it…',
			// CJK takes two.
			'126 BPM · 8A · 夜のバス、終電のあとで, 東京…'
		]);
	});
});

describe("a mix clip's timeline", () => {
	/** Any time at all: a DJ's report is theirs to write, past what the schema lets through. */
	const anyTime = fc.oneof(
		fc.double(),
		fc.constantFrom(Number.NaN, Infinity, -Infinity, 0, -1, 86_400),
		fc.integer({ min: 0, max: 86_400 })
	);

	it('runs six seconds in at most 37 frames, each a while, whatever times the report gives', async () => {
		await fc.assert(
			fc.property(
				anyTime,
				fc.array(anyTime, { maxLength: 2000 }),
				fc.array(fc.tuple(anyTime, anyTime), { maxLength: 50 }),
				(durationSecs, starts, gaps) => {
					const timeline = clipTimeline({
						...report(
							starts.map((start) => play(start)),
							gaps.map(([start, end]) => ({ start, end }))
						),
						mix: { ...sampleReport.mix, durationSecs }
					});

					expect(timeline.reduce((sum, { secs }) => sum + secs, 0)).toBeCloseTo(6, 9);
					expect(timeline.length).toBeLessThanOrEqual(6 * 6 + 1);
					expect(timeline.every(({ secs }) => Number.isFinite(secs) && secs > 0)).toBe(true);
				}
			),
			{ numRuns: 200 }
		);
	});

	it('takes a frame only for a change a sixth of a second after the last, showing the later line', () => {
		// 120 plays of 14.5 s each are 0.05 s apart in the clip.
		const plays = Array.from({ length: 120 }, (_, i) => play(i * 14.5, { title: `Track ${i}` }));
		const timeline = clipTimeline(report(plays));

		expect(timeline.length).toBeLessThanOrEqual(6 * 6 + 1);
		expect(timeline.slice(0, -1).every(({ secs }) => secs >= 1 / 6 - 1e-9)).toBe(true);
		expect(timeline.at(-1)?.line).toContain('Track 119');
	});

	it('drops a change at or past the end, and shows one before the start from it', () => {
		const plays = [
			play(-50, { title: 'Early' }),
			play(1740, { title: 'At the end' }),
			play(90_000, { title: 'Past it' })
		];

		expect(clipTimeline(report(plays)).map(({ line, secs }) => [line, secs])).toEqual([
			['126 BPM · 8A · Early, Ferrule', 6]
		]);
	});
});

/** A card with no waveform, as a clip's frames draw it under the sweep. */
const bare = { ...card, waveform: { low: [], mid: [], high: [] } };

/** The words, chips and drawings of the card `props` draw, as a clip's frame lays them over its backdrop. */
const words = async (props: MixCardProps) => drawCard((await layoutLayers(MixCard, props)).words, CARD.width);

describe('a mix clip', () => {
	it("shows each change in turn over the sweep, on its track's color, at the card's size", async () => {
		const clip = await drawMixClip(card, sampleReport);

		// Low Tide starts too soon after the stretch before it to show both, so it takes that stretch's place.
		expect(clip.frames.map(({ secs }) => Number(secs.toFixed(2)))).toEqual([1.03, 1.07, 1.28, 1.31, 1.31]);
		expect(await sharp(clip.frames[0].png).metadata()).toMatchObject(CARD);
		expect(clip.frames[3].png).toEqual(
			await words({ ...bare, line: nowPlaying(sampleReport)[4].line, swatch: onColour(playColor(3)) })
		);
		// Over the record going round, which the backdrop draws.
		expect(clip.backdrop).toHaveLength(48);
	});

	it('is only the card, without its waveform under the sweep, when nothing was found in the mix', async () => {
		const clip = await drawMixClip(card, report([]));
		const line = mixLine(sampleReport.mix.durationSecs, 0);

		expect(clip.frames.map(({ secs }) => secs)).toEqual([6]);
		expect(clip.frames[0].png).toEqual(await words({ ...bare, line }));
	});

	it('turns its record under none of the words any of its frames shows', async () => {
		const clip = await drawMixClip(card, sampleReport);
		const { field } = await fieldLayers(MixCard, { ...card, line: '' });

		expect(clip.backdrop).toHaveLength(48);

		for (const { under, drawn } of await backdropUnderFrames(clip, field.ground ?? ink.canvas)) {
			expect(under).toBe(0);
			expect(drawn).toBeGreaterThan(1000);
		}
	});

	it("sweeps the card's waveform: what's drawn between its cover and its footer lies inside, from edge to edge", async () => {
		const loud = Array(528).fill(255);

		const png = await renderCard(
			MixCard,
			{ ...card, waveform: { low: loud, mid: loud, high: loud }, line: 'line' },
			CARD.width
		);

		const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
		const ground = lookOf(card.title).ground;
		const canvas = [1, 3, 5].map((at) => Number.parseInt(ground.slice(at, at + 2), 16));
		const xs: number[] = [];
		const ys: number[] = [];

		// From under the cover (64 + 300) to above the footer (630 - 44 - 40).
		for (let y = 380; y < 546; y++) {
			for (let x = 0; x < info.width; x++) {
				const at = (y * info.width + x) * 3;

				if (canvas.some((channel, i) => Math.abs(data[at + i] - channel) > 8)) {
					xs.push(x);
					ys.push(y);
				}
			}
		}

		const { sweep } = await drawMixClip(card, sampleReport);
		const { width, height } = await sharp(sweep.frames[0]).metadata();

		expect([Math.min(...xs), Math.max(...xs)]).toEqual([sweep.x, sweep.x + width - 1]);
		expect(Math.min(...ys)).toBeGreaterThanOrEqual(sweep.y);
		expect(Math.max(...ys)).toBeLessThan(sweep.y + height);
	});
});

/** A sweep's picture's pixels, four bytes each. */
const pixelsOf = async (png: Uint8Array) => {
	const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });

	return { data, width: info.width, height: info.height };
};

type Pixels = Awaited<ReturnType<typeof pixelsOf>>;

const hexAt = ({ data, width }: Pixels, x: number, y: number) =>
	`#${[...data.subarray((y * width + x) * 4, (y * width + x) * 4 + 3)].map((v) => v.toString(16).padStart(2, '0')).join('')}`;

/** Column `x` of a sweep's picture: how many of its pixels are drawn, and the color of its middle one. */
function columnAt(pixels: Pixels, x: number) {
	let drawn = 0;

	for (let y = 0; y < pixels.height; y++) if (pixels.data[(y * pixels.width + x) * 4 + 3] > 0) drawn++;

	return { drawn, color: hexAt(pixels, x, pixels.height / 2) };
}

/** A track `overview` heights long, every column `height` tall. */
const flat = (height: number, columns = 200) => ({
	heights: Array<number>(columns).fill(height),
	colors: Array<string>(columns).fill('#2050ff')
});

/** A 120 s mix of two plays of 60 s, the first from its track's start: `first` and `second` change their tracks, `rest` the second. */
const twoPlays = (first: Partial<MixPlay['track']>, second: Partial<MixPlay['track']>, rest: Partial<MixPlay> = {}) =>
	({
		...report([
			{ ...play(0, { durationSecs: 200, ...first }), end: 60, trackStart: 0 },
			{ ...play(60, { durationSecs: 200, ...second }, rest), end: 120 }
		]),
		mix: { ...sampleReport.mix, durationSecs: 120 }
	}) satisfies MixReport;

/** The frame half way through the first play's stretch of the sweep and half way through the second's. */
const FIRST = 36;

const SECOND = 108;

/** Just behind the playhead, at the middle of the sweep's 1,056 pixels, where what's playing shows at full strength. */
const PLAYING = 520;

describe("a mix clip's sweep", () => {
	it('scrolls the waveform right to left, 22 pixels a frame, under a playhead that stands at the middle, round to its start', async () => {
		const { sweep } = await drawMixClip(card, sampleReport);
		const frames = await Promise.all(sweep.frames.map(pixelsOf));
		const fg = ink.fg.toLowerCase();

		expect(frames).toHaveLength(6 * 24);

		for (const frame of frames.filter((_, k) => k % 5 === 0)) {
			// Each column stops at its first pixel that isn't the playhead's: a string for every pixel of 29 frames took
			// about 0.85 s, and over 5 s under CI's load (LOC-1629).
			const head = Array.from({ length: frame.width }, (_, x) => x).filter((x) =>
				Array.from({ length: frame.height }, (_, y) => y).every((y) => hexAt(frame, x, y) === fg)
			);

			expect(head).toEqual([526, 527, 528, 529]);
		}

		// The last frame leads into the first, as the clip loops.
		for (const k of [10, 70, 130, 143]) {
			const [now, next] = [frames[k], frames[(k + 1) % frames.length]];

			const row = (frame: Pixels, y: number, from: number, to: number) =>
				frame.data.subarray((y * frame.width + from) * 4, (y * frame.width + to) * 4);

			expect(next.data.equals(now.data)).toBe(false);

			for (let y = 0; y < now.height; y++) expect(row(next, y, 0, 500).equals(row(now, y, 22, 522))).toBe(true);
		}
	});

	it("draws each play in its own track's color, as the mix page does, changing where the next one starts", async () => {
		const { sweep } = await drawMixClip(card, twoPlays({}, {}));
		const [first, coming, second] = await Promise.all([FIRST, 60, SECOND].map((k) => pixelsOf(sweep.frames[k])));

		expect(columnAt(first, PLAYING).color).toBe(playColor(0));
		expect(columnAt(second, PLAYING).color).toBe(playColor(1));
		// Half a second before the change, the second play is 264 pixels ahead of the playhead, and the first still under it.
		expect([PLAYING, PLAYING + 250, PLAYING + 280].map((x) => columnAt(coming, x).color)).toEqual([
			playColor(0),
			playColor(0),
			playColor(1)
		]);
	});

	it("draws each play from its own track's waveform, from where in the track it was played", async () => {
		const quietThenLoud = { heights: [...flat(40, 100).heights, ...flat(240, 100).heights], colors: flat(0).colors };

		const heights = async (mix: MixReport) => {
			const { sweep } = await drawMixClip(card, mix);

			return Promise.all([FIRST, SECOND].map(async (k) => columnAt(await pixelsOf(sweep.frames[k]), PLAYING).drawn));
		};

		// 40 and 240 of 255 come to 17 and 103 of the waveform's 112 pixels, and an edge drawn in part.
		expect(await heights(twoPlays({ overview: flat(40) }, { overview: flat(240) }))).toEqual([18, 104]);
		// The same track, from its quiet start and then from its loud second half.
		expect(
			await heights(twoPlays({ overview: quietThenLoud }, { overview: quietThenLoud }, { trackStart: 110 }))
		).toEqual([18, 104]);
	});

	it("draws a play whose track has no waveform from the mix's, as the card does, and only that play", async () => {
		const mix = (low: number, columns = 120) => ({
			...twoPlays({ overview: flat(40) }, { overview: undefined }),
			waveform: { secondsPerColumn: 1, low: Array<number>(columns).fill(low), mid: [], high: [] }
		});

		const drawn = async (low: number, columns?: number) => {
			const { sweep } = await drawMixClip(card, mix(low, columns));

			return Promise.all([FIRST, SECOND].map(async (k) => columnAt(await pixelsOf(sweep.frames[k]), PLAYING)));
		};

		expect(await drawn(120)).toEqual([
			{ drawn: 18, color: playColor(0) },
			{ drawn: 52, color: playColor(1) }
		]);
		expect(await drawn(240)).toEqual([
			{ drawn: 18, color: playColor(0) },
			{ drawn: 104, color: playColor(1) }
		]);
		// Nor has the mix, so nothing is drawn there.
		expect((await drawn(240, 0)).map((column) => column.drawn)).toEqual([18, 0]);
	});
});
