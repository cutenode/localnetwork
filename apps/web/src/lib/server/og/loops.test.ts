import { spawnSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import type { Component } from 'svelte';
import { describe, expect, it } from 'vitest';
import ArtistCard from '#lib/og/cards/ArtistCard.svelte';
import MixCard from '#lib/og/cards/MixCard.svelte';
import EventCard from '#lib/og/cards/EventCard.svelte';
import { event, listed, nextGig, party, performer, set, venue, waveform } from '#lib/og/cards/fixtures.ts';
import PerformerCard from '#lib/og/cards/PerformerCard.svelte';
import SetCard from '#lib/og/cards/SetCard.svelte';
import SiteCard from '#lib/og/cards/SiteCard.svelte';
import SpaceCard from '#lib/og/cards/SpaceCard.svelte';
import { pixelFrame } from '#lib/og/pixels.ts';
import { CARD, ink } from '#lib/og/style.ts';
import { backdropUnderFrames } from '#lib/server/testing/backdrops.ts';
import { silentLogger } from '../logger';
import { type Clip, createClipStore, FPS } from './clips';
import { drawLoop, LOOP_SECS } from './loops';
import { layoutLayers, renderCard } from './render';

/**
 * A card named `name`, as `component` draws it from `props`: its loop, and its layers, each drawn once for all its tests.
 */
const cardOf = <Props extends Record<string, unknown>>(name: string, component: Component<Props>, props: Props) => {
	let [loop, laid]: [Promise<Clip>?, ReturnType<typeof layoutLayers>?] = [];

	return {
		name,
		draw: () => (loop ??= drawLoop(component, props)),
		layers: () => (laid ??= layoutLayers(component, props))
	};
};

/**
 * Every card with a loop, as a clip draws it: with a monogram in place of a picture, which is a chip its backdrop keeps
 * clear of, so every pixel it draws is one the backdrop must leave alone.
 */
const LOOPS = [
	cardOf('a performer', PerformerCard, { ...performer, avatar: null }),
	cardOf('a performer with a next gig and a mix', PerformerCard, { ...performer, avatar: null, nextGig, waveform }),
	cardOf('a set', SetCard, { ...set, avatar: null }),
	cardOf('a mix', MixCard, {
		title: 'Late Room',
		performer: 'Neon Tide',
		cover: null,
		tracks: 31,
		waveform,
		line: '31 tracks'
	}),
	cardOf('the site', SiteCard, { listed }),
	cardOf('a venue', SpaceCard, { ...venue, picture: null }),
	cardOf('a party', SpaceCard, { ...party, picture: null }),
	cardOf('an artist', ArtistCard, {
		name: 'Ferrule',
		djCount: 12,
		tracks: [
			{ title: 'Night Bus', supports: 9 },
			{ title: 'Signal Path', supports: 4 }
		]
	})
];

/** Whether `ffmpeg` runs here: CI's runners have none, so what only a real encode shows is checked where it does. */
const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;

describe.each(LOOPS)("$name's loop", ({ draw, layers }) => {
	it('moves, and has no seam: going from its last frame back to its first changes no more than any step in between', async () => {
		const { field, clear } = await layers();

		const frames = Array.from({ length: LOOP_SECS * FPS }, (_, k) =>
			pixelFrame(field.loop(k / (LOOP_SECS * FPS)), { ...field, clear })
		);

		const steps = frames.map((frame, k) => {
			const next = frames[(k + 1) % frames.length];
			let changed = 0;

			for (let i = 0; i < frame.length; i++) if (frame[i] !== next[i]) changed++;

			return changed;
		});

		const seam = steps.pop()!;

		expect(Math.max(...steps)).toBeGreaterThan(0);
		expect(seam).toBeLessThanOrEqual(Math.max(...steps));
	});

	it('never draws its backdrop under its words, in any frame, and runs two seconds', async () => {
		const clip = await draw();
		const { ground = ink.canvas } = (await layers()).field;

		expect(clip.frames).toEqual([{ png: expect.any(Uint8Array), secs: LOOP_SECS }]);
		expect(clip.backdrop).toHaveLength(48);

		for (const { under, drawn } of await backdropUnderFrames(clip, ground)) {
			expect(under).toBe(0);
			expect(drawn).toBeGreaterThan(1000);
		}
	});

	it.skipIf(!hasFfmpeg)("weighs under 300 KB at the mix clip's settings", async () => {
		const dir = await mkdtemp(join(tmpdir(), 'og-loops-'));
		const clips = createClipStore({ dir, budget: 10_000_000, logger: silentLogger });

		try {
			await clips.warm('/og/loop.mp4', async (): Promise<Clip> => draw());
			const stored = await clips.file('/og/loop.mp4');

			expect(stored?.size).toBeGreaterThan(0);
			expect(stored?.size).toBeLessThan(300_000);
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	});
});

describe('a loop', () => {
	it("is the card when its words are laid over its first frame, for a backdrop whose loop starts where the card's is", async () => {
		const props = { ...performer, avatar: null };
		const clip = await drawLoop(PerformerCard, props);

		const over = await sharp(clip.backdrop[0])
			.composite([{ input: Buffer.from(clip.frames[0].png) }])
			.removeAlpha()
			.raw()
			.toBuffer();

		const card = await sharp(await renderCard(PerformerCard, props, CARD.width))
			.removeAlpha()
			.raw()
			.toBuffer();

		// Words drawn on their own and laid over come out a rounding away from words drawn in place.
		expect(over.every((value, i) => Math.abs(value - card[i]) <= 2)).toBe(true);
	});

	it("can't be made of a card without a backdrop to go round", async () => {
		await expect(layoutLayers(EventCard, event)).rejects.toThrow('a card without a moving backdrop');
	});

	it("leaves the card's canvas clear for the backdrop, at its own ground", async () => {
		const { words, field } = await layoutLayers(PerformerCard, { ...performer, avatar: null });
		const corner = await sharp(Buffer.from(words)).extract({ left: 0, top: 0, width: 4, height: 4 }).raw().toBuffer();

		expect(corner.every((value, i) => i % 4 !== 3 || value === 0)).toBe(true);
		expect(field.ground).not.toBe(ink.canvas);
	});
});
