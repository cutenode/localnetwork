import sharp from 'sharp';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import MixCard, { mixLine } from '#lib/og/cards/MixCard.svelte';
import { avatar } from '#lib/og/cards/fixtures.ts';
import type { MixPlay, MixReport } from '#lib/mix/report.ts';
import { sampleReport } from '#lib/mix/sample.ts';
import { CARD, ink } from '#lib/og/style.ts';
import { clipTimeline, drawMixClip, MIX_SWEEP, nowPlaying } from './mix-clip';
import { renderCard } from './render';

const card = { title: 'Late Room', performer: 'Neon Tide', cover: avatar, waveform: sampleReport.waveform };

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
			{ at: 0, line: '126 BPM · 8A · Night Bus, Ferrule' },
			{ at: 300, line: '126 BPM · 8A · Signal Path, Mira Okonkwo' },
			{ at: 610, line: '126 BPM · 9A · Halogen, Two Rooms' },
			{ at: 980, line: 'Not in the library' },
			// About as much as the card's line has room for.
			{ at: 1020, line: '126 BPM · 10A · Low Tide (Dub), Ferrule, Av…' },
			{ at: 1360, line: '126 BPM · 3B · Static Bloom, Kestrel Unit' }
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

	it('runs seven seconds in at most 38 frames, each a while, whatever times the report gives', () => {
		fc.assert(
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

					expect(timeline.reduce((sum, { secs }) => sum + secs, 0)).toBeCloseTo(7, 9);
					expect(timeline.length).toBeLessThanOrEqual(6 * 6 + 2);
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

		expect(timeline.length).toBeLessThanOrEqual(6 * 6 + 2);
		expect(timeline.slice(0, -2).every(({ secs }) => secs >= 1 / 6 - 1e-9)).toBe(true);
		expect(timeline.at(-2)?.line).toContain('Track 119');
	});

	it('drops a change at or past the end, and shows one before the start from it', () => {
		const plays = [
			play(-50, { title: 'Early' }),
			play(1740, { title: 'At the end' }),
			play(90_000, { title: 'Past it' })
		];

		expect(clipTimeline(report(plays)).map(({ line, secs }) => [line, secs])).toEqual([
			['126 BPM · 8A · Early, Ferrule', 6],
			[mixLine(sampleReport.mix.durationSecs, 3), 1]
		]);
	});
});

describe('a mix clip', () => {
	it("shows each change in turn over the sweep, the card's own frame last, at the card's size", async () => {
		const clip = await drawMixClip(card, sampleReport);

		expect(clip.sweep).toBe(MIX_SWEEP);
		// Low Tide starts too soon after the stretch before it to show both, so it takes that stretch's place.
		expect(clip.frames.map(({ secs }) => Number(secs.toFixed(2)))).toEqual([1.03, 1.07, 1.28, 1.31, 1.31, 1]);
		expect(await sharp(clip.frames[0].png).metadata()).toMatchObject(CARD);
		expect(clip.frames.at(-1)?.png).toEqual(
			await renderCard(MixCard, { ...card, line: mixLine(sampleReport.mix.durationSecs, 5) }, CARD.width)
		);
		expect(clip.frames[3].png).toEqual(
			await renderCard(MixCard, { ...card, line: nowPlaying(sampleReport)[4].line }, CARD.width)
		);
	});

	it('is only the card, over the sweep too, when nothing was found in the mix', async () => {
		const clip = await drawMixClip(card, report([]));
		const line = mixLine(sampleReport.mix.durationSecs, 0);

		expect(clip.frames.map(({ secs }) => secs)).toEqual([6, 1]);
		expect(clip.frames[0].png).toEqual(clip.frames[1].png);
		expect(clip.frames[1].png).toEqual(await renderCard(MixCard, { ...card, line }, CARD.width));
	});

	it("sweeps the card's waveform: what's drawn between its cover and its footer lies inside, from edge to edge", async () => {
		const loud = Array(528).fill(255);

		const png = await renderCard(
			MixCard,
			{ ...card, waveform: { low: loud, mid: loud, high: loud }, line: 'line' },
			CARD.width
		);

		const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
		const canvas = [1, 3, 5].map((at) => Number.parseInt(ink.canvas.slice(at, at + 2), 16));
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

		expect([Math.min(...xs), Math.max(...xs)]).toEqual([MIX_SWEEP.x, MIX_SWEEP.x + MIX_SWEEP.width - 1]);
		expect(Math.min(...ys)).toBeGreaterThanOrEqual(MIX_SWEEP.y);
		expect(Math.max(...ys)).toBeLessThan(MIX_SWEEP.y + MIX_SWEEP.height);
	});
});
