import { expect, it } from 'vitest';
import { defaultCover, drawCover } from '#lib/cover/render.ts';
import { coverPixels } from './cover-pixels.ts';
import { SCALE } from './style.ts';

/** `key`'s cover as the site's Cover draws it, `width`×`height` points on a canvas at SCALE pixels a point. */
function canvasPixels(key: string, width: number, height: number) {
	const canvas = document.createElement('canvas');
	canvas.width = width * SCALE;
	canvas.height = height * SCALE;
	const g = canvas.getContext('2d', { willReadFrequently: true })!;
	g.setTransform(SCALE, 0, 0, SCALE, 0, 0);
	drawCover(g, width, height, defaultCover(key));

	return g.getImageData(0, 0, canvas.width, canvas.height).data;
}

// A venue's thumbnail, an event's banner, and one under 120 points across, where Dither's squares are half the size.
it.each([
	['3lfvenuekey', 360, 360],
	['3lfeventkey', 1200, 630],
	['3lfsmallkey', 100, 75]
])("draws %s's cover at %i×%i with the same bytes as a canvas", (key, width, height) => {
	const drawn = coverPixels(key, width, height);

	expect([drawn.width, drawn.height]).toEqual([width * SCALE, height * SCALE]);
	const drawnByCanvas = canvasPixels(key, width, height);
	// A count, since toEqual walks millions of bytes too slowly to finish.
	const differing = drawn.data.filter((byte, at) => byte !== drawnByCanvas[at]).length;

	expect(drawn.data.length).toBe(drawnByCanvas.length);
	expect(differing).toBe(0);
});
