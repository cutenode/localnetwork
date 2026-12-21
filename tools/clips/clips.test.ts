import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import CLIP_ENCODE from '../../apps/web/src/lib/og/clip-encode.json' with { type: 'json' };
import { aggArgs, CLIPS, CLIPS_DIR, castOf, ffmpegArgs, STAMPS, stampOf } from './clips.ts';

const ROOT = join(import.meta.dirname, '../..');

const CLI = join(ROOT, 'tools/clips/cli.ts');

const has = (tool: string) => spawnSync(tool, ['-version']).status === 0 || spawnSync(tool, ['--version']).status === 0;

const capture = (path: string) => readFileSync(join(ROOT, path), 'utf8');

// A story's capture of the phrase strip: small, and moving in even steps.
const verse = capture('apps/web/src/lib/tui/captures/phrase-strip/into-the-verse.dark.cast');

const cast = (...lines: unknown[]) => lines.map((line) => JSON.stringify(line)).join('\n');

const HEADER = { version: 2, width: 10, height: 1, theme: { bg: '#000000' } };

describe('castOf', () => {
	it("reads a capture's size, background, and its last gap as the step it loops in", () => {
		// into-the-verse moves every 0.4 s, from 0 to 2.8000000000000003.
		expect(castOf(verse)).toEqual({ cols: 80, rows: 1, bg: '#09090b', step: 0.4, length: 3.2 });
	});

	it("refuses a capture that doesn't move", () => {
		expect(() => castOf(cast(HEADER, [0, 'o', 'x']))).toThrow('a capture that moves');
	});
});

it('fits the capture in the frame, less its margins, and encodes it as every share clip is', () => {
	const steps = castOf(cast(HEADER, [0, 'o', 'a'], [0.5, 'o', 'b'], [1, 'o', 'c']));

	// 1104 px across 10 cells at 0.6 px a pixel of font size.
	expect(aggArgs(steps, 'in.cast', 'out.gif')).toEqual([
		'--quiet',
		'--font-size',
		'184',
		'--last-frame-duration',
		'0.5',
		'in.cast',
		'out.gif'
	]);

	const args = ffmpegArgs(steps, 'out.gif', 'out.mp4');

	expect(args).toContain(
		'scale=w=1104:h=534:force_original_aspect_ratio=decrease:force_divisible_by=2:flags=lanczos,pad=1200:630:(ow-iw)/2:(oh-ih)/2:color=#000000'
	);
	expect(args.slice(args.indexOf('-t'), args.indexOf('-t') + 2 + CLIP_ENCODE.args.length)).toEqual([
		'-t',
		'1.5',
		...CLIP_ENCODE.args
	]);
	expect(args.at(-1)).toBe('out.mp4');
});

it('sizes a tall capture by its rows, so it fits the frame top to bottom', () => {
	const tall = castOf(cast({ ...HEADER, height: 10 }, [0, 'o', 'a'], [0.5, 'o', 'b']));

	// 534 px down 10 rows at 1.4 px a pixel of font size, under the 184 its 10 cells across would allow.
	expect(aggArgs(tall, 'in.cast', 'out.gif')[2]).toBe('38');
});

it('stamps a clip differently once its capture changes', () => {
	expect(stampOf(verse)).toMatch(/^[0-9a-f]{64}$/);
	expect(stampOf(verse.replace('Verse 1', 'Verse 9'))).not.toBe(stampOf(verse));
});

it('has every clip made from its capture as it is now (tools/regen/tool-clips.sh makes them again)', () => {
	// SAFETY: the command writes stamps.json as an object of clip names to hashes.
	const stamps = JSON.parse(readFileSync(join(ROOT, STAMPS), 'utf8')) as Record<string, string>;

	expect(Object.keys(stamps)).toEqual(Object.keys(CLIPS));

	for (const [name, path] of Object.entries(CLIPS)) {
		expect(stamps[name], name).toBe(stampOf(capture(path)));
		expect(existsSync(join(ROOT, CLIPS_DIR, `${name}.mp4`)), name).toBe(true);
	}
});

it("keeps each clip's index ahead of its frames, so a player starts before the end arrives", () => {
	for (const name of Object.keys(CLIPS)) {
		const bytes = readFileSync(join(ROOT, CLIPS_DIR, `${name}.mp4`)).toString('latin1');

		expect(bytes.indexOf('moov'), name).toBeLessThan(bytes.indexOf('mdat'));
	}
});

it.skipIf(!has('ffprobe'))("encodes each clip as H.264 High in yuv420p at the cards' size, with no sound", () => {
	for (const name of Object.keys(CLIPS)) {
		// SAFETY: ffprobe prints the streams it was asked about as JSON, under `streams`.
		const probe = JSON.parse(
			execFileSync(
				'ffprobe',
				[
					'-v',
					'error',
					'-show_entries',
					'stream=codec_type,codec_name,profile,pix_fmt,width,height',
					'-of',
					'json',
					join(ROOT, CLIPS_DIR, `${name}.mp4`)
				],
				{ encoding: 'utf8' }
			)
		) as { streams: unknown[] };

		expect(probe.streams, name).toEqual([
			{
				codec_type: 'video',
				codec_name: 'h264',
				profile: 'High',
				pix_fmt: 'yuv420p',
				width: CLIP_ENCODE.width,
				height: CLIP_ENCODE.height
			}
		]);
	}
});

describe.skipIf(!has('agg') || !has('ffmpeg'))('making the clips', () => {
	let scratch = '';

	afterEach(() => rmSync(scratch, { recursive: true, force: true }));

	/** Runs the command in `scratch`, with `text` as the locallibrary clip's capture, and gives back the clip. */
	const make = (text: string) => {
		const path = join(scratch, CLIPS.locallibrary);

		mkdirSync(dirname(path), { recursive: true });
		writeFileSync(path, text);
		execFileSync('node', [CLI], { cwd: scratch, stdio: 'pipe' });

		// SAFETY: the command writes stamps.json as an object of clip names to hashes.
		return {
			mp4: readFileSync(join(scratch, CLIPS_DIR, 'locallibrary.mp4')),
			stamps: JSON.parse(readFileSync(join(scratch, STAMPS), 'utf8')) as Record<string, string>
		};
	};

	it('gives the same bytes again for the same capture, and new ones once the capture changes', () => {
		scratch = mkdtempSync(join(tmpdir(), 'clips-test-'));

		// Two frames a tenth of a second apart, so each clip is a few frames: encoding a real recording three times
		// takes most of the test timeout under a busy lane.
		const short = [verse.split('\n')[0], cast([0, 'o', 'Intro'], [0.1, 'o', ' Verse'])].join('\n');

		const first = make(short);
		const again = make(short);
		const changed = make(short.replace(' Verse', ' Outro'));

		expect(first.stamps).toEqual({ locallibrary: stampOf(short) });
		expect(again.mp4.equals(first.mp4)).toBe(true);
		expect(changed.mp4.equals(first.mp4)).toBe(false);
		expect(changed.stamps.locallibrary).not.toBe(first.stamps.locallibrary);
	});
});
