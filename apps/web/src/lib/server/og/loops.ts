import { LRUCache } from 'lru-cache';
import sharp from 'sharp';
import type { Component } from 'svelte';
import { type Box, type MovingBackdrop, pixelFrame, type SvgBackdrop } from '#lib/og/pixels.ts';
import { CARD } from '#lib/og/style.ts';
import { dataUrlBytes } from './cards';
import { type Clip, FPS } from './clips';
import { clipPaths } from './paths';
import { drawCard, drawPixels, layoutLayers, type Png, renderCard } from './render';
import type { Drawing } from './serve';

/** How long a card's loop runs, in seconds: once round its backdrop. */
export const LOOP_SECS = 2;

/** How many video frames a loop has. */
const LOOP_FRAMES = LOOP_SECS * FPS;

/** How sharp reads a frame's pixels: RGB at the card's size. */
const RAW = { raw: { ...CARD, channels: 3 } } as const;

/**
 * An SVG backdrop at `t` over its picture, which is read once, leaving `clear` alone. A loop comes back through the same
 * SVGs on its way round, so each is drawn once.
 */
async function overPicture({ picture, svg }: SvgBackdrop, clear: readonly Box[]) {
	const under = await sharp(dataUrlBytes(picture))
		.resize({ ...CARD, fit: 'cover' })
		.removeAlpha()
		.raw()
		.toBuffer();

	const drawn = new Map<string, Buffer>();

	return async (t: number) => {
		const source = svg(t, clear);
		const over = drawn.get(source) ?? Buffer.from(drawPixels(source, CARD.width));

		drawn.set(source, over);

		// resvg's pixels are premultiplied by their alpha.
		return sharp(under, RAW).composite([{ input: over, raw: { ...CARD, channels: 4, premultiplied: true } }]);
	};
}

/**
 * A backdrop once round its loop, LOOP_FRAMES card-sized pictures that leave `clear` alone, one at a time, so only one
 * frame's pixels are held at once: a field drawn straight from its paint as pixels (pixelFrame), or an SVG backdrop drawn
 * as the card is over its picture (overPicture). The frame after the last is the first.
 */
export async function backdropFrames(field: MovingBackdrop, clear: readonly Box[]): Promise<Png[]> {
	const frames: Png[] = [];

	const frameAt =
		'svg' in field
			? await overPicture(field, clear)
			: async (t: number) => sharp(pixelFrame(field.loop(t), { ...field, clear }), RAW);

	for (let k = 0; k < LOOP_FRAMES; k++) {
		const image = await frameAt(k / LOOP_FRAMES);

		// Fast over small: the PNGs only go as far as ffmpeg, which reads them faster than sharp squeezes them.
		const png = await image.png({ compressionLevel: 1 }).toBuffer();

		frames.push(new Uint8Array(png));
	}

	return frames;
}

/**
 * A card's loop (Clip): its words, chips and drawings laid out once and drawn over its backdrop going once round
 * (backdropFrames), so nothing but the backdrop moves and it never runs under them.
 */
export async function drawLoop<Props extends Record<string, unknown>>(
	component: Component<Props>,
	props: Props
): Promise<Clip> {
	const { words, clear, field } = await layoutLayers(component, props);

	return {
		frames: [{ png: await drawCard(words, CARD.width), secs: LOOP_SECS }],
		backdrop: await backdropFrames(field, clear)
	};
}

/** How many cards' loops are remembered (loopOf): far more than the cards kept in memory (serve.ts). */
const REMEMBERED = 10_000;

/** The address of each card's loop, by the card's: the latest drawn in this process. */
const latest = new LRUCache<string, string>({ max: REMEMBERED });

/** Where the loop of the card at `card` goes, if it was drawn in this process: it's there once clips.stored says so. */
export const loopOf = (card: string): string | undefined => latest.get(card);

/**
 * `component` drawn as the card at `card` (renderCard), its loop made in the background (clips.ts) unless pauseOgClips is
 * on or a picture it shows didn't load (`drawing`), as its loop's address keeps it for good. `did` is the DJ whose card
 * it is, if anyone's (clipPaths.loop). Its loop's address is the card's (loopOf).
 */
export async function renderWithLoop<Props extends Record<string, unknown>>(
	{ app, flags }: Pick<App.Locals, 'app' | 'flags'>,
	{ card, did = null, drawing }: { card: string; did?: string | null; drawing: Drawing },
	component: Component<Props>,
	props: Props
): Promise<Png> {
	const png = await renderCard(component, props);

	if (flags.pauseOgClips || drawing.partial) return png;
	const path = clipPaths.loop(did, JSON.stringify(props));

	latest.set(card, path);
	void app.clips.warm(path, () => drawLoop(component, props));

	return png;
}
