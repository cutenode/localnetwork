import { defaultCover, drawCover } from '#lib/cover/render.ts';
import type { CardColors } from '#lib/types.ts';
import { cardLook } from './pixels.ts';
import { SCALE } from './style.ts';

/** What drawCover uses of a canvas to draw Dither. */
type Drawn = 'fillStyle' | 'fillRect' | 'globalAlpha' | 'globalCompositeOperation' | 'imageSmoothingEnabled';

/** A cover's pixels, RGBA, as a canvas's getImageData gives them. */
export type CoverPixels = { width: number; height: number; data: Uint8ClampedArray<ArrayBuffer> };

/**
 * The generated cover a record shows without art of its own (defaultCover: Dither, seeded from `key`), drawn
 * `width`×`height` points at SCALE pixels a point: the pixels a canvas draws at that scale. Dither paints opaque squares
 * with fillStyle and fillRect and nothing else, so the server, which has no canvas, draws it with just those. With
 * `own` card colors, it's drawn in those (cardLook) instead of the ones its seed picks.
 */
export function coverPixels(key: string, width: number, height: number, own?: CardColors | null): CoverPixels {
	const [w, h] = [width * SCALE, height * SCALE];
	const data = new Uint8ClampedArray(w * h * 4);
	// A pixel at a time, RGBA in memory, which is a word's bytes low to high on the little-endian CPUs this runs on.
	const pixels = new Uint32Array(data.buffer);
	let fill = 0;

	const g: Pick<CanvasRenderingContext2D, Drawn> = {
		globalAlpha: 1,
		globalCompositeOperation: 'source-over',
		imageSmoothingEnabled: false,
		set fillStyle(hex: string) {
			// The covers' colors are all #rrggbb.
			const rgb = Number.parseInt(hex.slice(1), 16);
			fill = (0xff000000 | ((rgb & 0xff) << 16) | (rgb & 0xff00) | (rgb >> 16)) >>> 0;
		},
		fillRect(x: number, y: number, across: number, down: number) {
			const [left, right] = [Math.max(0, x * SCALE), Math.min(w, (x + across) * SCALE)];

			for (let row = Math.max(0, y * SCALE); row < Math.min(h, (y + down) * SCALE); row++) {
				pixels.fill(fill, row * w + left, row * w + right);
			}
		}
	};

	// SAFETY: drawCover uses only these to draw Dither: it sets alpha, compositing and smoothing to what change nothing
	// for opaque squares on whole pixels, then paints them with fillStyle and fillRect.
	drawCover(g as CanvasRenderingContext2D, width, height, defaultCover(key), null, cardLook(own));

	return { width: w, height: h, data };
}

/** A cover as coverPixels draws it, as a PNG data URL, for a browser's live preview (the server has coverImage). */
export function coverUrl(key: string, width: number, height: number, own?: CardColors | null): string {
	const { data, ...size } = coverPixels(key, width, height, own);
	const canvas = Object.assign(document.createElement('canvas'), size);

	canvas.getContext('2d')?.putImageData(new ImageData(data, size.width, size.height), 0, 0);

	return canvas.toDataURL();
}
