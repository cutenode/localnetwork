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

	return Promise.all(
		backdrop.map(async (png) => {
			const frame = await sharp(png).removeAlpha().raw().toBuffer();
			let [under, drawn] = [0, 0];

			for (let i = 0; i < shown.length; i++) {
				if (frame[i * 3] === r && frame[i * 3 + 1] === g && frame[i * 3 + 2] === b) continue;
				drawn++;
				under += shown[i];
			}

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
