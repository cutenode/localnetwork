import pTimeout from 'p-timeout';
import sharp from 'sharp';
import type { PerformerCardProps } from '#lib/og/cards/PerformerCard.svelte';
import { ink, SCALE } from '#lib/og/style.ts';
import { addressOf } from '#lib/places.ts';
import type { Core } from '../core';
import { AVATAR_MAX_BYTES, AVATAR_TYPES } from '../images';
import type { Logger } from '../logger';
import type { ShownPerformer } from '../shown-performer';
import type { Drawing } from './serve';

/**
 * The most pixels a stored picture may have to be drawn on a card: more than any phone or most cameras take (a 7,700 ×
 * 5,200 photo), and far short of a decompression bomb, a small file that decodes to gigabytes.
 */
const MAX_INPUT_PIXELS = 40_000_000;

/**
 * How long a card waits for a stored picture, in milliseconds, before it's drawn without it. A card waits in a queue of
 * a few (serve.ts), and crawlers give up on a slow picture after a few seconds.
 */
export const PICTURE_WAIT_MS = 3000;

/**
 * A picture cropped to `width`×`height` as a JPEG data URL, at SCALE times as many pixels: a type Satori draws (it can't
 * WebP), and only as many pixels as the card shows. The crop keeps what draws the eye (a face, the brightest and most
 * colorful part) rather than the middle, so a DJ at the edge of a wide photo stays in it. Null unless the bytes,
 * whatever type they were stored as, are a picture of a type `accept` lists (sharp would also read an SVG or a TIFF)
 * within MAX_INPUT_PIXELS.
 */
export async function cardImage(
	bytes: Uint8Array,
	{ width, height, accept }: { width: number; height: number; accept: ReadonlySet<string> },
	log: Logger
): Promise<string | null> {
	try {
		const picture = sharp(bytes, { limitInputPixels: MAX_INPUT_PIXELS });
		const { format } = await picture.metadata();

		if (!accept.has(`image/${format}`)) {
			log.warn("a card's picture isn't a type its lexicon accepts", { format });

			return null;
		}

		const jpeg = await picture
			.rotate()
			.resize(width * SCALE, height * SCALE, { fit: 'cover', position: sharp.strategy.attention })
			.flatten({ background: ink.canvas })
			.jpeg({ quality: 85 })
			.toBuffer();

		return `data:image/jpeg;base64,${jpeg.toString('base64')}`;
	} catch (cause) {
		log.warn("couldn't read a picture for a card", { err: cause });

		return null;
	}
}

/** The bytes of a `data:` URL's base64 payload, as mix reports embed their covers. */
export const dataUrlBytes = (url: string): Uint8Array => Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');

/**
 * What `fetch` gives, or null when it fails or takes longer than PICTURE_WAIT_MS. Then the card is drawn without the
 * picture and `drawing` is told, so that card is kept only a short while and drawn again later.
 */
export async function storedPicture<T>(fetch: () => Promise<T>, drawing: Drawing, log: Logger): Promise<T | null> {
	try {
		return await pTimeout(fetch(), { milliseconds: PICTURE_WAIT_MS });
	} catch (cause) {
		log.warn("drew a card without its picture, which didn't load", { err: cause });
		drawing.partial = true;

		return null;
	}
}

/** A performer's picture, `size` points square, or null without one or when it doesn't load (see storedPicture). */
export async function performerAvatar(
	core: Core,
	performer: Pick<ShownPerformer, 'repo' | 'basics'>,
	size: number,
	drawing: Drawing,
	log: Logger
): Promise<string | null> {
	const cid = performer.basics.avatar?.ref.$link;
	const { fetchBlob } = core;

	if (!cid || !fetchBlob) return null;
	const blob = await storedPicture(() => fetchBlob(performer.repo, cid, AVATAR_MAX_BYTES), drawing, log);

	return blob && cardImage(blob.bytes, { width: size, height: size, accept: AVATAR_TYPES }, log);
}

/** What a performer's card shows of them, with `avatar` as its picture. */
export const performerCard = (
	{ name, kind, basics, performer }: ShownPerformer,
	avatar: string | null
): PerformerCardProps => ({
	name,
	kind,
	city: addressOf(basics.location)?.locality ?? '',
	genres: (performer.genres ?? []).slice(0, 4),
	avatar
});
