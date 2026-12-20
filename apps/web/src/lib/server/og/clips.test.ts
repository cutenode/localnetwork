import { chmod, mkdir, mkdtemp, readdir, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isHttpError } from '@sveltejs/kit';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type Logger, silentLogger } from '../logger';
import { type Clip, FPS, clipResponse, createClipStore, ffmpegArgs, frameList } from './clips';

let dir: string;

beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), 'og-clips-'));
});

afterEach(async () => {
	await rm(dir, { recursive: true, force: true });
});

/**
 * A clip of `count` frames of one byte, each shown a second, over a backdrop of two pictures of one byte, with a sweep
 * of a picture of one byte each video frame.
 */
const clip = (count = 2): Required<Clip> => ({
	frames: Array.from({ length: count }, (_, i) => ({ png: new Uint8Array([i]), secs: 1 })),
	backdrop: [new Uint8Array([0]), new Uint8Array([1])],
	sweep: { x: 72, y: 402, frames: Array.from({ length: count * FPS }, (_, i) => new Uint8Array([i % 256])) }
});

/**
 * A stand-in for ffmpeg, which CI's runners don't have: it notes each run's arguments, its frames' list and its pictures, and writes
 * `bytes` to the file it's told to, or fails with `fails`.
 */
async function standIn({ bytes = 'mp4 bytes', fails = false } = {}) {
	const bin = join(dir, 'bin');
	const runs = join(bin, 'runs');
	await mkdir(bin, { recursive: true });

	const script = fails
		? '#!/bin/sh\necho "no encoder" >&2\nexit 1\n'
		: `#!/bin/sh\nfor last; do :; done\necho "$*" >> '${runs}'\ncat frames.txt >> '${runs}'\nls backdrop-*.png sweep-*.png >> '${runs}'\nprintf '${bytes}' > "$last"\n`;

	await writeFile(join(bin, 'ffmpeg'), script);
	await chmod(join(bin, 'ffmpeg'), 0o755);

	return {
		ffmpeg: join(bin, 'ffmpeg'),
		/** The arguments of each run. */
		runs: async () =>
			(await readFile(runs, 'utf8').catch(() => '')).split('\n').filter((line) => line.startsWith('-nostdin')),
		/** Everything noted, frames' lists and the sweep's pictures too. */
		notes: () => readFile(runs, 'utf8')
	};
}

/** A store in `dir/store` with `budget` bytes, encoding with `ffmpeg`, noting to `logger`. */
const store = (ffmpeg: string, { budget = 1000, logger = silentLogger }: { budget?: number; logger?: Logger } = {}) =>
	createClipStore({ dir: join(dir, 'store'), budget, logger, ffmpeg });

describe("ffmpeg's arguments", () => {
	it('encode H.264 High in yuv420p at 24 fps with its index first and no sound, as long as the frames run', () => {
		const args = ffmpegArgs(
			{ ...clip(3), frames: clip(3).frames.map((frame) => ({ ...frame, secs: 2.5 })) },
			'f.txt',
			'o.mp4'
		);

		const after = (flag: string) => args[args.indexOf(flag) + 1];

		expect(after('-i')).toBe('f.txt');
		expect(after('-c:v')).toBe('libx264');
		expect(after('-profile:v')).toBe('high');
		expect(after('-pix_fmt')).toBe('yuv420p');
		expect(after('-r')).toBe('24');
		expect(after('-movflags')).toBe('+faststart');
		// No bigger than iMessage takes, whatever the frames.
		expect(after('-fs')).toBe('10000000');
		expect(after('-t')).toBe('7.5');
		expect(args).toContain('-an');
		expect(args.at(-1)).toBe('o.mp4');
		// The backdrop goes round under the frames for as long as they run, and the sweep's pictures go over them where
		// the clip says, until they run out.
		expect(args.slice(args.indexOf('-stream_loop'), args.lastIndexOf('-i') + 2)).toEqual([
			'-stream_loop',
			'-1',
			'-framerate',
			'24',
			'-i',
			'backdrop-%d.png',
			'-framerate',
			'24',
			'-i',
			'sweep-%d.png'
		]);
		expect(after('-filter_complex')).toBe(
			'[0:v]fps=24,format=rgba[frames];[1:v][frames]overlay=eof_action=repeat[card];[card][2:v]overlay=x=72:y=402,format=yuv420p[v]'
		);
	});

	it('lay the frames over the backdrop alone for a clip without a sweep', () => {
		const args = ffmpegArgs({ ...clip(1), sweep: undefined }, 'f.txt', 'o.mp4');

		expect(args).not.toContain('sweep-%d.png');
		expect(args[args.indexOf('-filter_complex') + 1]).toBe(
			'[0:v]fps=24,format=rgba[frames];[1:v][frames]overlay=eof_action=repeat,format=yuv420p[v]'
		);
	});

	it("list each frame for its time, and the last one twice so its time isn't dropped", () => {
		expect(frameList([...clip(2).frames, { png: new Uint8Array(), secs: 0.5 }])).toBe(
			'ffconcat version 1.0\nfile 0.png\nduration 1\nfile 1.png\nduration 1\nfile 2.png\nduration 0.5\nfile 2.png\n'
		);
	});
});

describe('the clip store', () => {
	it('makes a clip in the background from its frames, once however often it is asked for, and then has it', async () => {
		const ffmpeg = await standIn();
		const clips = store(ffmpeg.ffmpeg);
		const draw = vi.fn<() => Promise<Clip>>(async () => clip(2));

		expect(await clips.stored('/og/a.mp4')).toBe(false);
		const first = clips.warm('/og/a.mp4', draw);
		// Asked again while it's on its way, it's the same one.
		expect(clips.warm('/og/a.mp4', draw)).toBe(first);
		await first;
		await clips.warm('/og/a.mp4', draw);

		expect(draw).toHaveBeenCalledTimes(1);
		expect(await ffmpeg.runs()).toHaveLength(1);
		expect(await ffmpeg.notes()).toContain(
			'file 0.png\nduration 1\nfile 1.png\nduration 1\nfile 1.png\nbackdrop-0.png\nbackdrop-1.png\nsweep-0.png\nsweep-1.png'
		);
		expect(await clips.stored('/og/a.mp4')).toBe(true);
		const stored = await clips.file('/og/a.mp4');
		expect(stored?.size).toBe(9);
		expect(await readFile(stored!.file, 'utf8')).toBe('mp4 bytes');
		expect(await clips.file('/og/b.mp4')).toBeNull();
		// Only the clip is left: each encode's folder goes when it's done.
		expect(await readdir(join(dir, 'store', 'tmp'))).toEqual([]);
	});

	it('remembers only the last 1,000 clips that failed', async () => {
		const clips = store((await standIn()).ffmpeg);
		const fail = async () => Promise.reject(new Error('no picture'));

		for (let i = 0; i <= 1000; i++) await clips.warm(`/og/${i}.mp4`, fail);

		// The first was forgotten, so it's tried again at once; the last is still waiting out its ten minutes.
		const draw = vi.fn<() => Promise<Clip>>(async () => clip());
		await clips.warm('/og/1000.mp4', draw);
		expect(draw).not.toHaveBeenCalled();
		await clips.warm('/og/0.mp4', draw);
		expect(draw).toHaveBeenCalledOnce();
	});

	it('logs a clip that fails and keeps nothing, and tries it again ten minutes on', async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		const warn = vi.fn<Logger['warn']>();
		const logger = { ...silentLogger, warn };
		const failing = await standIn({ fails: true });

		await store(failing.ffmpeg, { logger }).warm('/og/a.mp4', async () => clip());

		expect(warn).toHaveBeenCalledWith('could not make a clip', {
			err: expect.objectContaining({ stderr: 'no encoder\n' })
		});
		const clips = store((await standIn()).ffmpeg, { logger });
		expect(await clips.stored('/og/a.mp4')).toBe(false);
		await clips.warm('/og/a.mp4', async () => {
			throw new Error('no picture');
		});
		expect(warn).toHaveBeenLastCalledWith('could not make a clip', { err: new Error('no picture') });
		expect(await readdir(join(dir, 'store'))).toEqual(['tmp']);

		const draw = vi.fn<() => Promise<Clip>>(async () => clip());
		vi.advanceTimersByTime(9 * 60_000);
		await clips.warm('/og/a.mp4', draw);
		expect(draw).not.toHaveBeenCalled();

		vi.advanceTimersByTime(60_000);
		await clips.warm('/og/a.mp4', draw);
		expect(await clips.stored('/og/a.mp4')).toBe(true);
		vi.useRealTimers();
	});

	it('turns a clip away, and says so, while 16 are waiting their turn', async () => {
		const info = vi.fn<Logger['info']>();
		const clips = store((await standIn()).ffmpeg, { logger: { ...silentLogger, info } });
		const { promise: drawn, resolve: draw } = Promise.withResolvers<void>();

		const held = async () => {
			await drawn;

			return clip();
		};

		// Waiting is the same whether a clip is then made or not, so those in between fail to draw rather than each start
		// an encode: 17 stand-in runs took past 5 s on a busy Mac (LOC-1633).
		const heldThenFails = async () => {
			await drawn;

			throw new Error('no picture');
		};

		const warmed = [clips.warm('/og/0.mp4', held)];
		// The first is being made, so the next 16 wait.
		await vi.waitFor(() => expect(info).toHaveBeenCalledWith('encoding a clip'));

		for (let i = 1; i <= 17; i++) warmed.push(clips.warm(`/og/${i}.mp4`, i < 16 ? heldThenFails : held));
		draw();
		await Promise.all(warmed);

		expect(info).toHaveBeenCalledWith('turned away a clip: too many waiting to be made', {
			clip: { path: '/og/17.mp4' },
			waiting: 16
		});
		expect(await clips.stored('/og/16.mp4')).toBe(true);
		expect(await clips.stored('/og/17.mp4')).toBe(false);
	});

	it('kills an ffmpeg that takes past its time', async () => {
		const warn = vi.fn<Logger['warn']>();
		const bin = join(dir, 'hangs');
		await writeFile(bin, '#!/bin/sh\nexec sleep 30\n');
		await chmod(bin, 0o755);

		const clips = createClipStore({
			dir: join(dir, 'store'),
			budget: 1000,
			logger: { ...silentLogger, warn },
			ffmpeg: bin,
			timeout: 50
		});

		const started = performance.now();

		await clips.warm('/og/a.mp4', async () => clip());

		expect(performance.now() - started).toBeLessThan(5000);
		expect(warn).toHaveBeenCalledWith('could not make a clip', {
			err: expect.objectContaining({ killed: true, signal: 'SIGKILL' })
		});
	});

	it.each<[string, Clip['frames']]>([
		['more frames than any clip has', clip(65).frames.map((frame) => ({ ...frame, secs: 0.1 }))],
		['longer than any clip runs', clip(3).frames.map((frame) => ({ ...frame, secs: 3 }))],
		['a frame with no time', [{ png: new Uint8Array(), secs: Number.NaN }]],
		['a frame before its start', [{ png: new Uint8Array(), secs: -1 }, ...clip(1).frames]]
	])('refuses %s without running ffmpeg', async (_name, frames) => {
		const warn = vi.fn<Logger['warn']>();
		const ffmpeg = await standIn();

		await store(ffmpeg.ffmpeg, { logger: { ...silentLogger, warn } }).warm('/og/a.mp4', async () => ({
			...clip(),
			frames
		}));

		expect(warn).toHaveBeenCalledWith('could not make a clip', {
			err: expect.objectContaining({ message: expect.stringContaining('is past its limits') })
		});
		expect(await ffmpeg.runs()).toEqual([]);
	});

	it("refuses a backdrop that doesn't go round a whole number of times without running ffmpeg, as it couldn't loop", async () => {
		const warn = vi.fn<Logger['warn']>();
		const ffmpeg = await standIn();
		const short = clip();

		await store(ffmpeg.ffmpeg, { logger: { ...silentLogger, warn } }).warm('/og/a.mp4', async () => ({
			...short,
			backdrop: [...short.backdrop, new Uint8Array([2]), new Uint8Array([3]), new Uint8Array([4])]
		}));

		expect(warn).toHaveBeenCalledWith('could not make a clip', {
			err: new Error("a backdrop of 5 pictures doesn't go round a clip of 2 s")
		});
		expect(await ffmpeg.runs()).toEqual([]);
	});

	it("refuses a sweep that doesn't run the whole clip without running ffmpeg, as it couldn't loop", async () => {
		const warn = vi.fn<Logger['warn']>();
		const ffmpeg = await standIn();
		const short = clip();

		await store(ffmpeg.ffmpeg, { logger: { ...silentLogger, warn } }).warm('/og/a.mp4', async () => ({
			...short,
			sweep: { ...short.sweep, frames: short.sweep.frames.slice(1) }
		}));

		expect(warn).toHaveBeenCalledWith('could not make a clip', {
			err: new Error("a sweep of 47 pictures doesn't cover a clip of 2 s")
		});
		expect(await ffmpeg.runs()).toEqual([]);
	});

	it('drops the least recently used clips past its budget, from the volume too', async () => {
		const info = vi.fn<Logger['info']>();
		const clips = store((await standIn()).ffmpeg, { budget: 20, logger: { ...silentLogger, info } });

		await clips.warm('/og/a.mp4', async () => clip());
		await clips.warm('/og/b.mp4', async () => clip());
		// Serving a makes b the least recently used.
		await clips.file('/og/a.mp4');
		await clips.warm('/og/c.mp4', async () => clip());
		await vi.waitFor(async () => expect(await readdir(join(dir, 'store'))).toHaveLength(3));

		expect(await clips.stored('/og/a.mp4')).toBe(true);
		expect(await clips.stored('/og/b.mp4')).toBe(false);
		expect(await clips.stored('/og/c.mp4')).toBe(true);
		expect(info).toHaveBeenCalledWith('dropped the least recently used clip', {
			clip: { name: expect.stringMatching(/^[0-9a-f]{32}\.mp4$/), bytes: 9 }
		});
	});

	it('finds the clips on the volume when it starts, oldest used first, and drops one left half made', async () => {
		const { ffmpeg } = await standIn();
		const first = store(ffmpeg);
		await first.warm('/og/old.mp4', async () => clip());
		await first.warm('/og/new.mp4', async () => clip());
		const old = (await first.file('/og/old.mp4'))!.file;
		await utimes(old, new Date('2026-01-01'), new Date('2026-01-01'));
		await writeFile(join(dir, 'store', 'tmp', 'half.mp4'), 'half');

		const restarted = store(ffmpeg, { budget: 20 });
		expect(await restarted.stored('/og/old.mp4')).toBe(true);
		await restarted.warm('/og/third.mp4', async () => clip());

		expect(await restarted.stored('/og/old.mp4')).toBe(false);
		expect(await restarted.stored('/og/new.mp4')).toBe(true);
		expect(await readdir(join(dir, 'store', 'tmp'))).toEqual([]);
	});
});

describe('a clip as a response', () => {
	const stored = async () => {
		await writeFile(join(dir, 'clip.mp4'), '0123456789');

		return { file: join(dir, 'clip.mp4'), size: 10 };
	};

	it('is the whole file, kept for good and named by its version', async () => {
		const response = clipResponse(await stored(), null, 'v1');

		expect(response.status).toBe(200);
		expect(Object.fromEntries(response.headers)).toEqual({
			'accept-ranges': 'bytes',
			'cache-control': 'public, max-age=31536000, immutable',
			'content-length': '10',
			'content-type': 'video/mp4',
			etag: '"v1"',
			'x-content-type-options': 'nosniff'
		});
		expect(await response.text()).toBe('0123456789');
	});

	it('is the range a player asks for, or a 416 past the end', async () => {
		const part = clipResponse(await stored(), 'bytes=2-5', 'v1');

		expect(part.status).toBe(206);
		expect(part.headers.get('content-range')).toBe('bytes 2-5/10');
		expect(part.headers.get('content-length')).toBe('4');
		expect(await part.text()).toBe('2345');

		const past = clipResponse(await stored(), 'bytes=10-', 'v1');
		expect(past.status).toBe(416);
		expect(past.headers.get('content-range')).toBe('bytes */10');
	});

	it("is a 404 when there's no clip", () => {
		let thrown: unknown;

		try {
			clipResponse(null, null, 'v1');
		} catch (cause) {
			thrown = cause;
		}

		expect(isHttpError(thrown) && thrown.status).toBe(404);
	});
});
