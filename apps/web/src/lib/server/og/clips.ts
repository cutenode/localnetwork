import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, mkdtemp, readdir, rename, rm, stat, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { promisify } from 'node:util';
import { error } from '@sveltejs/kit';
import { LRUCache } from 'lru-cache';
import PQueue from 'p-queue';
import type { Logger } from '../logger';
import { parseRange } from '../media/audio';
import type { Png } from './render';
import { IMMUTABLE } from './serve';

/** Pictures laid over a clip at `x` and `y`, one each video frame. */
export type Sweep = { x: number; y: number; frames: Png[] };

/**
 * A link-preview clip as it's encoded: card-sized `frames`, each shown for `secs` in turn, over the card-sized pictures of
 * `backdrop`, one a video frame (FPS) going round, and under the pictures of `sweep` at `x` and `y`, one each video frame
 * for the whole clip. Players loop a clip, so its last picture has to lead into its first as smoothly as into any other
 * (clip-loop.test.ts).
 */
export type Clip = {
	frames: { png: Png; secs: number }[];
	backdrop: Png[];
	sweep?: Sweep;
};

/** How long a clip's sweep runs, in seconds. */
export const SWEEP_SECS = 6;

/** A clip's video frames a second, which its sweep is drawn at. */
export const FPS = 24;

/** About 1.5 MB a clip: iMessage takes 10 MB for a preview's video and picture together. */
const BITRATE = ['-b:v', '1500k', '-maxrate', '2000k', '-bufsize', '3000k'];

/**
 * The most a clip may run, in seconds, have frames and weigh, in bytes, whatever its frames say: they come from a DJ's
 * own report. A mix's runs 6 s in at most 37 frames (mix-clip.ts), and iMessage takes 10 MB for a preview.
 */
const MAX_SECS = 8;

const MAX_FRAMES = 64;

const MAX_BYTES = 10_000_000;

/** How long ffmpeg may take before it's killed, in milliseconds: an encode takes about half a second. */
const ENCODE_MS = 60_000;

/** Clips that may wait their turn to be made; past that, a page view asks for none. */
const WAITING = 16;

/** How long a clip that failed is left before it's tried again, in milliseconds, as a partial card is kept. */
const RETRY_MS = 10 * 60_000;

/** How many failed clips are remembered to wait out RETRY_MS. */
const FAILED_KEPT = 1000;

/** Clips kept on the volume before the least recently used go: about 1,300 of them. */
export const CLIP_BYTES = 2 * 1024 ** 3;

/** A backdrop's or a sweep's picture's name in an encode's folder, as ffmpeg's image sequence names them by `%d`. */
const pictureName = (layer: 'backdrop' | 'sweep', i: number | '%d') => `${layer}-${i}.png`;

/**
 * ffmpeg's arguments for `clip`, whose frames' list is `list` and whose output is `out`, both in its folder with its
 * backdrop's and sweep's pictures (pictureName). The backdrop goes round for as long as the frames run.
 */
export function ffmpegArgs({ frames, sweep }: Clip, list: string, out: string): string[] {
	const sequence = (layer: 'backdrop' | 'sweep') => ['-framerate', String(FPS), '-i', pictureName(layer, '%d')];

	const graph = [
		`[0:v]fps=${FPS},format=rgba[frames]`,
		`[1:v][frames]overlay=eof_action=repeat${sweep ? `[card];[card][2:v]overlay=x=${sweep.x}:y=${sweep.y}` : ''},format=yuv420p[v]`
	].join(';');

	const secs = frames.reduce((sum, frame) => sum + frame.secs, 0);

	return [
		'-nostdin',
		'-loglevel',
		'error',
		'-f',
		'concat',
		'-i',
		list,
		'-stream_loop',
		'-1',
		...sequence('backdrop'),
		...(sweep ? sequence('sweep') : []),
		'-filter_complex',
		graph,
		'-map',
		'[v]',
		'-c:v',
		'libx264',
		'-profile:v',
		'high',
		'-preset',
		'veryfast',
		'-pix_fmt',
		'yuv420p',
		'-r',
		String(FPS),
		...BITRATE,
		'-movflags',
		'+faststart',
		'-an',
		'-t',
		String(secs),
		'-fs',
		String(MAX_BYTES),
		'-y',
		out
	];
}

/**
 * The concat demuxer's list of `frames`, named by their place, each shown for its `secs`. The last is named twice, as
 * the demuxer otherwise drops its duration.
 */
export const frameList = (frames: Clip['frames']) =>
	[
		'ffconcat version 1.0',
		...frames.flatMap(({ secs }, i) => [`file ${i}.png`, `duration ${secs}`]),
		`file ${frames.length - 1}.png`,
		''
	].join('\n');

/** A file's name in the store: a hash of its address, which has a DID's colons in it. */
const fileName = (path: string) => `${createHash('sha256').update(path).digest('hex').slice(0, 32)}.mp4`;

/**
 * Link-preview clips kept as files in `dir` (a folder on the volume), up to `budget` bytes, least recently used out
 * first. A clip is only ever made in the background by `warm`, one at a time with `ffmpeg` in a child process, so a
 * crawler never waits on one: a page names its clip once it's here.
 */
export function createClipStore({
	dir,
	budget,
	logger,
	ffmpeg = 'ffmpeg',
	timeout = ENCODE_MS
}: {
	dir: string;
	budget: number;
	logger: Logger;
	ffmpeg?: string;
	/** How long ffmpeg may take, in milliseconds. */
	timeout?: number;
}) {
	const tmp = join(dir, 'tmp');

	const files = new LRUCache<string, number>({
		maxSize: budget,
		sizeCalculation: (bytes) => bytes,
		// A clip is never set twice or deleted, so only the least recently used ones are disposed of.
		noDisposeOnSet: true,
		dispose: (bytes, name) => {
			logger.info('dropped the least recently used clip', { clip: { name, bytes } });
			void unlink(join(dir, name)).catch((cause: unknown) => logger.warn('could not delete a clip', { err: cause }));
		}
	});

	/** What's on the volume, oldest first, once a process; a clip that was being made when it stopped is dropped. */
	let loaded: Promise<void> | undefined;

	const load = () =>
		(loaded ??= (async () => {
			await rm(tmp, { recursive: true, force: true });
			await mkdir(tmp, { recursive: true });
			const names = (await readdir(dir)).filter((name) => name.endsWith('.mp4'));

			const found = await Promise.all(
				names.map(async (name) => {
					const { size, mtimeMs } = await stat(join(dir, name));

					return { name, size, mtimeMs };
				})
			);

			for (const { name, size } of found.toSorted((a, b) => a.mtimeMs - b.mtimeMs)) files.set(name, size);
		})());

	const queue = new PQueue({ concurrency: 1 });
	/** The clips on their way, by name. */
	const warming = new Map<string, Promise<void>>();
	/** When each clip last failed, by name, for the FAILED_KEPT that failed last: a flood of missing clips can't grow it. */
	const failed = new LRUCache<string, number>({ max: FAILED_KEPT });

	/** Encodes `clip` into the store as `name`, in a folder of its own that goes when it's done. */
	async function encode(clip: Clip, name: string) {
		const secs = clip.frames.reduce((sum, frame) => sum + frame.secs, 0);

		if (!(clip.frames.length <= MAX_FRAMES && secs <= MAX_SECS && clip.frames.every((frame) => frame.secs >= 0))) {
			throw new Error(`a clip of ${clip.frames.length} frames over ${secs} s is past its limits`);
		}

		// A sweep that ran out would leave the frames bare for the rest of the clip, and a backdrop cut off partway round
		// would start again from elsewhere: either is a jump before the clip loops.
		const count = Math.round(secs * FPS);

		if (clip.sweep && clip.sweep.frames.length !== count) {
			throw new Error(`a sweep of ${clip.sweep.frames.length} pictures doesn't cover a clip of ${secs} s`);
		}

		if (count % clip.backdrop.length !== 0) {
			throw new Error(`a backdrop of ${clip.backdrop.length} pictures doesn't go round a clip of ${secs} s`);
		}

		const work = await mkdtemp(join(tmp, 'clip-'));

		try {
			await Promise.all([
				...clip.frames.map(({ png }, i) => writeFile(join(work, `${i}.png`), png)),
				...clip.backdrop.map((png, i) => writeFile(join(work, pictureName('backdrop', i)), png)),
				...(clip.sweep?.frames ?? []).map((png, i) => writeFile(join(work, pictureName('sweep', i)), png))
			]);
			await writeFile(join(work, 'frames.txt'), frameList(clip.frames));
			await promisify(execFile)(ffmpeg, ffmpegArgs(clip, 'frames.txt', 'clip.mp4'), {
				cwd: work,
				timeout,
				killSignal: 'SIGKILL'
			});
			const { size } = await stat(join(work, 'clip.mp4'));
			await rename(join(work, 'clip.mp4'), join(dir, name));
			files.set(name, size);

			return size;
		} finally {
			await rm(work, { recursive: true, force: true });
		}
	}

	return {
		/** Whether the clip at `path` is here. */
		async stored(path: string): Promise<boolean> {
			await load();

			return files.has(fileName(path));
		},

		/** The clip at `path`'s file and size, or null when it isn't here. */
		async file(path: string): Promise<{ file: string; size: number } | null> {
			await load();
			const name = fileName(path);
			const size = files.get(name);

			return size === undefined ? null : { file: join(dir, name), size };
		},

		/**
		 * Makes the clip at `path` from what `draw` gives, unless it's here by its turn. Asking again while it's on its way
		 * gets the same one. Past WAITING clips waiting their turn, and within RETRY_MS of its last failure, it isn't asked
		 * for at all: page views ask for a missing clip, and a crawler can bring many.
		 */
		warm(path: string, draw: (log: Logger) => Promise<Clip>): Promise<void> {
			const name = fileName(path);
			const pending = warming.get(name);

			if (pending) return pending;
			const failedAt = failed.get(name);

			if (failedAt !== undefined && Date.now() - failedAt < RETRY_MS) return Promise.resolve();

			if (queue.size >= WAITING) {
				logger.info('turned away a clip: too many waiting to be made', { clip: { path }, waiting: queue.size });

				return Promise.resolve();
			}

			const made = queue
				.add(() =>
					logger.job(
						'og-clip',
						async () => {
							await load();

							if (files.has(name)) return;
							const started = performance.now();
							logger.info('encoding a clip');

							try {
								const clip = await draw(logger);
								const bytes = await encode(clip, name);
								failed.delete(name);
								logger.set({
									clip: { ms: Math.round(performance.now() - started), bytes, frames: clip.frames.length }
								});
							} catch (cause) {
								failed.set(name, Date.now());
								logger.warn('could not make a clip', { err: cause });
							}
						},
						{ clip: { path } }
					)
				)
				.finally(() => warming.delete(name));

			warming.set(name, made);

			return made;
		},

		/** Resolves once every clip asked for is made. */
		idle: () => queue.onIdle()
	};
}

/**
 * A stored clip as a response, or a 404 when there's none: all of it, or the one range a `Range` header asks for, as
 * players ask. `version` names it, so it's kept for good.
 */
export function clipResponse(stored: { file: string; size: number } | null, range: string | null, version: string) {
	if (!stored) error(404, 'Not found');
	const { file, size } = stored;
	const asked = parseRange(range, size);
	const headers = { 'accept-ranges': 'bytes', etag: `"${version}"`, 'x-content-type-options': 'nosniff' };

	if (asked === 'unsatisfiable') {
		return new Response(null, { status: 416, headers: { ...headers, 'content-range': `bytes */${size}` } });
	}

	const { start, end } = asked ?? { start: 0, end: size - 1 };
	// SAFETY: a file's read stream gives Buffers, which are Uint8Arrays.
	const body = Readable.toWeb(createReadStream(file, { start, end })) as ReadableStream<Uint8Array>;

	return new Response(body, {
		status: asked ? 206 : 200,
		headers: {
			...headers,
			'content-type': 'video/mp4',
			'content-length': String(end - start + 1),
			'cache-control': IMMUTABLE,
			...(asked && { 'content-range': `bytes ${start}-${end}/${size}` })
		}
	});
}
