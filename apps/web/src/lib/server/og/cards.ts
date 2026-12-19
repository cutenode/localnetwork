import pTimeout from 'p-timeout';
import sharp from 'sharp';
import { asShowDate, nightLabel } from '#lib/format.ts';
import type { PerformerCardProps } from '#lib/og/cards/PerformerCard.svelte';
import { coverPixels } from '#lib/og/cover-pixels.ts';
import { ink, SCALE } from '#lib/og/style.ts';
import { addressOf } from '#lib/places.ts';
import { isCancelled } from '#lib/shows.ts';
import { LINK_KINDS, labelFor } from '#lib/taxonomy/options.ts';
import type { CardColors, ShowView } from '#lib/types.ts';
import type { Core } from '../core';
import { AVATAR_MAX_BYTES, AVATAR_TYPES } from '../images';
import type { Logger } from '../logger';
import type { UnclaimedDjView } from '../services/unclaimed-djs';
import type { ShownPerformer } from '../shown-performer';
import type { Drawing } from './serve';

/**
 * The most pixels a stored picture may have to be drawn on a card: more than any phone or most cameras take (a 7,700 ×
 * 5,200 photo), and far short of a decompression bomb, a small file that decodes to gigabytes.
 */
const MAX_INPUT_PIXELS = 40_000_000;

/**
 * How long a card waits for what it shows from elsewhere (a stored picture, a mix's tracklist, a DJ's next gig), in
 * milliseconds, before it's drawn without it. A card waits in a queue of a few (serve.ts), and crawlers give up on a slow
 * picture after a few seconds.
 */
export const WAIT_MS = 3000;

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

/**
 * The generated cover a record without art of its own shows (coverPixels), `width`×`height` points, as a PNG data URL.
 * Flat squares in a few colors, which a PNG keeps exactly, in under 100 KB at a card's size. `own` are the record's
 * card colors, which the cover is drawn in when it has them.
 */
export async function coverImage(key: string, width: number, height: number, own?: CardColors | null): Promise<string> {
	const { data, ...size } = coverPixels(key, width, height, own);

	const png = await sharp(data, { raw: { ...size, channels: 4 } })
		.png()
		.toBuffer();

	return `data:image/png;base64,${png.toString('base64')}`;
}

/** The bytes of a `data:` URL's base64 payload, as mix reports embed their covers. */
export const dataUrlBytes = (url: string): Uint8Array => Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');

/**
 * What `fetch` gives, or null when it fails or takes longer than WAIT_MS. Then the card is drawn without it and
 * `drawing` is told, so that card is kept only a short while and drawn again later.
 */
export async function inTime<T>(fetch: () => Promise<T>, drawing: Drawing, log: Logger): Promise<T | null> {
	try {
		return await pTimeout(fetch(), { milliseconds: WAIT_MS });
	} catch (cause) {
		log.warn("drew a card without part of it, which didn't load", { err: cause });
		drawing.partial = true;

		return null;
	}
}

/** A performer's picture, `size` points square, or null without one or when it doesn't load (see inTime). */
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
	const blob = await inTime(() => fetchBlob(performer.repo, cid, AVATAR_MAX_BYTES), drawing, log);

	return blob && cardImage(blob.bytes, { width: size, height: size, accept: AVATAR_TYPES }, log);
}

/** What a performer's card shows of them, with `avatar` as its picture, in their card colors. */
export const performerCard = (
	{ name, kind, basics, performer }: ShownPerformer,
	avatar: string | null
): PerformerCardProps => ({
	name,
	kind,
	city: addressOf(basics.location)?.locality ?? '',
	tags: (performer.genres ?? []).slice(0, 4),
	avatar,
	colors: performer.cardColors
});

/** What a DJ's card says of their next gig: the first of `shows` that isn't cancelled, or null without one. */
export function nextGig(shows: ShowView[]): PerformerCardProps['nextGig'] {
	const show = shows.find(({ event }) => !isCancelled(event));

	if (!show) return null;
	const { name, venue, location } = show.event;

	return {
		night: nightLabel(asShowDate(show.event.startsAt)),
		place: [name, [venue, location.city].filter(Boolean).join(', ')].filter(Boolean).join(' · ')
	};
}

/** What the card of a DJ who hasn't claimed their page shows: their name, and where to find them. */
export const unclaimedDjCard = ({ name, links }: Pick<UnclaimedDjView, 'name' | 'links'>): PerformerCardProps => ({
	name,
	kind: 'DJ · Not on Local Network yet',
	city: '',
	tags: [...new Set(links.map((link) => labelFor(LINK_KINDS, link.kind)))],
	avatar: null
});
