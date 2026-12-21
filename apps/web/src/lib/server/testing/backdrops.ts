import sharp from 'sharp';
import type { Component } from 'svelte';
import { assert } from 'vitest';
import { rgb } from '#lib/og/pixels.ts';
import { CARD } from '#lib/og/style.ts';
import type { Clip } from '#lib/server/og/clips.ts';
import { layoutLayers } from '#lib/server/og/render.ts';

/**
 * How a clip's backdrop sits under its frames, a picture at a time: `under`, its pixels off `ground` where any frame
 * draws a word, chip or drawing, and `drawn`, all its pixels off `ground`.
 */
export async function backdropUnderFrames({ frames, backdrop }: Clip, ground: string) {
	const shown = new Uint8Array(CARD.width * CARD.height);

	for (const { png } of frames) {
		const alpha = await sharp(png).ensureAlpha().extractChannel(3).raw().toBuffer();

		for (let i = 0; i < shown.length; i++) shown[i] |= alpha[i] > 0 ? 1 : 0;
	}

	const [r, g, b] = rgb(ground);
	// Four pixels of ground, as the three 4-byte words they fill. A backdrop is mostly ground, so four pixels that match
	// it are passed over at once: a pixel at a time, a mix clip's 48 took longer to check than to draw (LOC-1633).
	const [ground0, ground1, ground2] = new Uint32Array(new Uint8Array([r, g, b, r, g, b, r, g, b, r, g, b]).buffer);
	const quads = Math.floor(shown.length / 4);

	return Promise.all(
		backdrop.map(async (png) => {
			const frame = await sharp(png).removeAlpha().raw().toBuffer();
			const words = new Uint32Array(new Uint8Array(frame).buffer, 0, quads * 3);
			let [under, drawn] = [0, 0];

			const count = (i: number) => {
				if (frame[i * 3] === r && frame[i * 3 + 1] === g && frame[i * 3 + 2] === b) return;
				drawn++;
				under += shown[i];
			};

			for (let q = 0; q < quads; q++) {
				if (words[q * 3] === ground0 && words[q * 3 + 1] === ground1 && words[q * 3 + 2] === ground2) continue;

				for (let i = q * 4; i < q * 4 + 4; i++) count(i);
			}

			for (let i = quads * 4; i < shown.length; i++) count(i);

			return { under, drawn };
		})
	);
}

/** `component` laid out as a clip draws it (layoutLayers), its backdrop a field, as every card's is but a press kit's. */
export async function fieldLayers<Props extends Record<string, unknown>>(component: Component<Props>, props: Props) {
	const { field, ...laid } = await layoutLayers(component, props);

	assert(!('svg' in field), 'a card whose backdrop is a field');

	return { ...laid, field };
}
