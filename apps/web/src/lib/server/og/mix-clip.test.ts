import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import MixCard, { mixLine } from '#lib/og/cards/MixCard.svelte';
import { avatar } from '#lib/og/cards/fixtures.ts';
import type { MixPlay, MixReport } from '#lib/mix/report.ts';
import { sampleReport } from '#lib/mix/sample.ts';
import { CARD, ink } from '#lib/og/style.ts';
import { drawMixClip, MIX_SWEEP, nowPlaying } from './mix-clip';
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

	it('draws a frame of its own only for a change a sixth of a second after the last', async () => {
		// 120 plays of 14.5 s each are 0.05 s apart in the clip.
		const plays = Array.from({ length: 120 }, (_, i) => play(i * 14.5, { title: `Track ${i}` }));
		const clip = await drawMixClip(card, report(plays));

		expect(clip.frames.length).toBeLessThanOrEqual(6 * 6 + 1);
		expect(clip.frames.reduce((sum, { secs }) => sum + secs, 0)).toBeCloseTo(7);
	});

	it('is only the card, when nothing was found in the mix', async () => {
		const clip = await drawMixClip(card, report([]));

		expect(clip.frames.map(({ secs }) => secs)).toEqual([1]);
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
