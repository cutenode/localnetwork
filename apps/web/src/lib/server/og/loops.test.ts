import { spawnSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import type { Component } from 'svelte';
import { beforeAll, describe, expect, it } from 'vitest';
import ArtistCard from '#lib/og/cards/ArtistCard.svelte';
import MixCard from '#lib/og/cards/MixCard.svelte';
import EventCard from '#lib/og/cards/EventCard.svelte';
import { event, listed, nextGig, party, performer, photo, set, venue, waveform } from '#lib/og/cards/fixtures.ts';
import PerformerCard from '#lib/og/cards/PerformerCard.svelte';
import PressKitCard from '#lib/og/cards/PressKitCard.svelte';
import SetCard from '#lib/og/cards/SetCard.svelte';
import SiteCard from '#lib/og/cards/SiteCard.svelte';
import SpaceCard from '#lib/og/cards/SpaceCard.svelte';
import { pixelFrame } from '#lib/og/pixels.ts';
import { CARD, ink } from '#lib/og/style.ts';
import { backdropUnderFrames, fieldLayers } from '#lib/server/testing/backdrops.ts';
import { silentLogger } from '../logger';
import { type Clip, createClipStore, FPS } from './clips';
import { drawLoop, LOOP_SECS } from './loops';
import { layoutLayers, renderCard } from './render';

/**
 * A card named `name`, as `component` draws it from `props`: its loop and its layers, each drawn once for all its tests,
 * and the card itself.
 */
const cardOf = <Props extends Record<string, unknown>>(name: string, component: Component<Props>, props: Props) => {
	let [loop, laid]: [Promise<Clip>?, ReturnType<typeof fieldLayers<Props>>?] = [];

	return {
		name,
		draw: () => (loop ??= drawLoop(component, props)),
		layers: () => (laid ??= fieldLayers(component, props)),
		render: () => renderCard(component, props, CARD.width)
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

/** How many bytes the clip `draw` makes comes to, encoded at the mix clip's settings. */
async function encodedSize(draw: () => Promise<Clip>) {
	const dir = await mkdtemp(join(tmpdir(), 'og-loops-'));
	const clips = createClipStore({ dir, budget: 10_000_000, logger: silentLogger });

	try {
		await clips.warm('/og/loop.mp4', draw);

		return (await clips.file('/og/loop.mp4'))?.size;
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}

/** Whether `ffmpeg` runs here: CI's runners have none, so what only a real encode shows is checked where it does. */
const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;

/**
 * Each byte at which `frame` and `next` differ. A step changes 2% of a frame at most, so four equal bytes are skipped at
 * a time: a loop over every byte of 48 frames took most of a second under coverage (LOC-1633).
 */
function* changedBytes(frame: Uint8Array, next: Uint8Array) {
	const [words, nextWords] = [frame, next].map(
		(bytes) => new Uint32Array(new Uint8Array(bytes).buffer, 0, bytes.length >> 2)
	);

	for (let w = 0; w < words.length; w++) {
		if (words[w] === nextWords[w]) continue;

		for (let i = w * 4; i < w * 4 + 4; i++) if (frame[i] !== next[i]) yield i;
	}

	for (let i = words.length * 4; i < frame.length; i++) if (frame[i] !== next[i]) yield i;
}

describe.each(LOOPS)("$name's loop", ({ draw, layers }) => {
	it('moves, and has no seam: going from its last frame back to its first changes no more than any step in between', async () => {
		const { field, clear } = await layers();

		const frames = Array.from({ length: LOOP_SECS * FPS }, (_, k) =>
			pixelFrame(field.loop(k / (LOOP_SECS * FPS)), { ...field, clear })
		);

		const steps = frames.map((frame, k) => [...changedBytes(frame, frames[(k + 1) % frames.length])].length);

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
		const size = await encodedSize(draw);

		expect(size).toBeGreaterThan(0);
		expect(size).toBeLessThan(300_000);
	});
});

/**
 * Whether a card's words laid over its loop's first frame come out as its card does, each channel within
 * `tolerance`. Words drawn on their own and laid over come out a rounding away from words drawn in place.
 */
async function overFirstFrame({ draw, render }: ReturnType<typeof cardOf>, tolerance = 2) {
	const clip = await draw();

	const over = await sharp(clip.backdrop[0])
		.composite([{ input: Buffer.from(clip.frames[0].png) }])
		.removeAlpha()
		.raw()
		.toBuffer();

	const card = await sharp(await render())
		.removeAlpha()
		.raw()
		.toBuffer();

	return over.every((value, i) => Math.abs(value - card[i]) <= tolerance);
}

/** A press kit with a photo, whose halftone breathes over it. */
const KIT = cardOf('a press kit', PressKitCard, {
	performer: { ...performer, avatar: null },
	headline: 'Rolling techno, all night',
	photo
});

// Its halftone is the slowest loop to draw, so it's drawn once before the tests that read it, whichever comes first.
beforeAll(KIT.draw);

describe("a press kit's loop", () => {
	it('breathes its halftone with no seam, and never under its words', async () => {
		const clip = await KIT.draw();
		const frames = await Promise.all(clip.backdrop.map((png) => sharp(png).removeAlpha().raw().toBuffer()));
		const words = await sharp(clip.frames[0].png).ensureAlpha().extractChannel(3).raw().toBuffer();

		const steps = frames.map((frame, k) => {
			const step = { changed: 0, under: 0 };

			for (const i of changedBytes(frame, frames[(k + 1) % frames.length])) {
				step.changed++;
				step.under += words[Math.floor(i / 3)] ? 1 : 0;
			}

			return step;
		});

		const biggest = Math.max(...steps.map(({ changed }) => changed));

		expect(clip.backdrop).toHaveLength(48);
		expect(steps.at(-1)!.changed).toBeLessThanOrEqual(biggest);
		expect(biggest).toBeGreaterThan(0);
		expect(steps.map(({ under }) => under)).toEqual(steps.map(() => 0));
	});

	it.skipIf(!hasFfmpeg)("weighs under 300 KB at the mix clip's settings", async () => {
		expect(await encodedSize(KIT.draw)).toBeLessThan(300_000);
	});

	it("goes round the performer's backdrop when it has no photo", async () => {
		const { field } = await layoutLayers(PressKitCard, { performer, headline: null, photo: null });

		expect(field).toHaveProperty('loop');
	});
});

describe('a loop', () => {
	it("is the card when its words are laid over its first frame, for a backdrop whose loop starts where the card's is", async () => {
		expect(await overFirstFrame(LOOPS[0])).toBe(true);
	});

	it("is a press kit's card when its words are laid over its first frame", async () => {
		// Satori draws a photo through a clip and a mask, which smooth its sharp edges a few levels more.
		expect(await overFirstFrame(KIT, 12)).toBe(true);
	});

	it("can't be made of a card without a backdrop to go round", async () => {
		await expect(layoutLayers(EventCard, event)).rejects.toThrow('a card without a moving backdrop');
	});

	it("leaves the card's canvas clear for the backdrop, at its own ground", async () => {
		const { words, field } = await fieldLayers(PerformerCard, { ...performer, avatar: null });
		const corner = await sharp(Buffer.from(words)).extract({ left: 0, top: 0, width: 4, height: 4 }).raw().toBuffer();

		expect(corner.every((value, i) => i % 4 !== 3 || value === 0)).toBe(true);
		expect(field.ground).not.toBe(ink.canvas);
	});
});
