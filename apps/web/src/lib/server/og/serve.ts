import { LRUCache } from 'lru-cache';
import PQueue from 'p-queue';
import type { Logger } from '../logger';
import { cardPaths } from './paths';
import type { Png } from './render';

/** Card URLs that name a record's version: the card at one never changes. */
export const IMMUTABLE = 'public, max-age=31536000, immutable';

/** How long a card that can change at the same address is kept, in seconds: an artist's counts, a DJ's next gig. */
export const HOUR = 3600;

export const HOURLY = `public, max-age=${HOUR}`;

/** How long a card that changes less often is kept, in seconds: the site's, and an event's lineup pictures. */
export const DAY = 86400;

export const DAILY = `public, max-age=${DAY}`;

/**
 * How long a card drawn without a picture that didn't load is kept, in seconds, here and by whoever fetched it, before
 * it's drawn again with the picture.
 */
const PARTIAL_SECONDS = 600;

const PARTIAL = `public, max-age=${PARTIAL_SECONDS}`;

/** What a card's drawing tells the server about it: `partial` once a picture it shows didn't load (cards.ts). */
export type Drawing = { partial: boolean };

/** A card as it's kept. */
type Kept = { png: Png } & Drawing;

/**
 * Rendered cards kept in memory, by URL. One replica and no CDN in front means every crawler's fetch reaches the app,
 * and a link shared in a busy chat brings several within a minute. 32 MB holds a few hundred cards (the stories' weigh
 * 60 to 100 KB at 2400×1260, one over a camera photo about 280 KB at half that, up to 600 KB over a noisy one), enough
 * for the links being shared at any one time, and is small beside the Node heap.
 */
const CACHE_BYTES = 32 * 1024 * 1024;

/**
 * Cards drawn at once. Drawing is CPU on the one event loop, so more at a time finishes none sooner and only holds more
 * decoded photos in memory.
 */
const RENDERS = 2;

/**
 * Cards that may wait their turn, so the last waits about 4.5 s, within the "few seconds" Meta's crawler gives a card.
 * The slowest card took 0.67 s, and 0.77 s cold (one over a grainy camera photo, mostly resvg drawing it), and resvg
 * draws one at a time on the event loop: 6 × 0.75 s. The rest are turned away to come back after RETRY_AFTER.
 */
const WAITING = 6;

/**
 * What a card that reads the DJ directory answers while the directory is offline: try again in a minute. Not kept, so
 * the card is drawn once it's back.
 */
export const directoryOffline = () =>
	new Response("The DJ directory isn't answering right now.", {
		status: 503,
		headers: { 'retry-after': '60', 'cache-control': 'no-store' }
	});

/** How long a turned-away crawler is asked to wait, in seconds. */
const RETRY_AFTER = 5;

class Busy extends Error {}

const png = (body: Png, cacheControl: string) =>
	new Response(body, { headers: { 'content-type': 'image/png', 'cache-control': cacheControl } });

/**
 * Where a card goes while drawing is paused (pauseOgCards): to the site's card, which is kept a day, so a
 * crawler that read a page before the pause still gets a picture. Not kept, so the card comes back with the flag off.
 */
export function sendToSiteCard(log: Logger, path: string): Response {
	log.info('card drawing paused', { card: path, flag: 'pauseOgCards' });

	return new Response(null, { status: 302, headers: { location: cardPaths.site, 'cache-control': 'no-store' } });
}

/**
 * Serves cards from a cache of `budget` bytes, least recently used out first, drawing a missing one with at most
 * `concurrency` drawing at once and `waiting` more queued. Past that, a request is answered 503 with Retry-After rather
 * than queued without end. A request for a card being drawn waits for that drawing.
 */
export function createCardServer({
	budget,
	concurrency,
	waiting
}: {
	budget: number;
	concurrency: number;
	waiting: number;
}) {
	const cache = new LRUCache<string, Kept, () => Promise<Kept>>({
		maxSize: budget,
		sizeCalculation: (card) => card.png.byteLength,
		fetchMethod: async (_key, _stale, { context, options }) => {
			const card = await context();

			// lru-cache keeps the card with the options as the fetch leaves them.
			if (card.partial) options.ttl = PARTIAL_SECONDS * 1000;

			return card;
		}
	});

	/** `card` as a response, kept by whoever fetched it as `cacheControl` says, or briefly if it's partial. */
	const send = ({ png: body, partial }: Kept, cacheControl: string) => png(body, partial ? PARTIAL : cacheControl);

	const queue = new PQueue({ concurrency });

	return {
		cache,

		/** The card at `path` if one is kept, without drawing it. */
		kept(path: string, cacheControl = IMMUTABLE): Response | null {
			const card = cache.get(path);

			return card ? send(card, cacheControl) : null;
		},

		/**
		 * The card at `path`, kept or drawn by `draw` and kept, for `ttl` milliseconds when it can change (an artist's
		 * counts), or PARTIAL_SECONDS when a picture it shows didn't load. Each drawing's time goes to the request's log.
		 */
		async respond(
			log: Logger,
			path: string,
			draw: (drawing: Drawing) => Promise<Png>,
			{ cacheControl = IMMUTABLE, ttl }: { cacheControl?: string; ttl?: number } = {}
		): Promise<Response> {
			const card = cache.get(path);

			if (card) return send(card, cacheControl);

			try {
				const drawn = await cache.forceFetch(path, {
					ttl,
					context: () => {
						if (queue.size >= waiting) throw new Busy();

						return queue.add(async () => {
							const started = performance.now();
							const drawing: Drawing = { partial: false };
							const rendered = await draw(drawing);
							const ms = Math.round(performance.now() - started);
							log.set({ card: { path, ms, bytes: rendered.byteLength, partial: drawing.partial } });

							return { png: rendered, ...drawing };
						});
					}
				});

				return send(drawn, cacheControl);
			} catch (cause) {
				if (!(cause instanceof Busy)) throw cause;
				log.warn('turned away a card: too many waiting to be drawn', { card: path, waiting: queue.size });

				return new Response('Too many previews being drawn. Try again in a few seconds.', {
					status: 503,
					headers: { 'retry-after': String(RETRY_AFTER), 'cache-control': 'no-store' }
				});
			}
		}
	};
}

export const cards = createCardServer({ budget: CACHE_BYTES, concurrency: RENDERS, waiting: WAITING });
