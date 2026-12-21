import { z } from 'zod';
import type { StrongRef } from '#lib/types.ts';
import type { JsonObject } from '@atproto/lex-json';
import type { Logger } from './logger';

const API = 'https://api.plyr.fm';

/** Where plyr.fm serves public audio (its CDN), the one audio host the site's CSP allows for plyr. */
const AUDIO_ORIGIN = 'https://audio.plyr.fm';

const TIMEOUT_MS = 5_000;

/** How long an answer is reused, so a set played again soon doesn't ask plyr.fm again. */
const FRESH_MS = 5 * 60_000;

const CACHE_SIZE = 200;

/**
 * The parts of an `fm.plyr.track` record (https://lexicon.garden/nsid/fm.plyr.track) the player reads. A support gate
 * or a protected copy in an `audioSpace` means its file isn't public.
 */
const recordSchema = z.object({
	audioUrl: z.string().optional(),
	imageUrl: z.string().optional(),
	supportGate: z.unknown().optional(),
	audioSpace: z.unknown().optional()
});

/**
 * The parts of plyr.fm's answer for a track (`/tracks/<id>` and `/tracks/by-uri` redirect to
 * `fm.plyr.unspecced.getTrack`) the site reads: the numeric ID its track pages and player use, which tracks uploaded
 * before plyr's records have, and the track's own record once plyr has written it.
 */
const answerSchema = z.object({
	legacy_id: z.number().int().nullish(),
	record: z.object({ uri: z.string(), cid: z.string() }).nullish()
});

/** An https URL, or undefined for anything else. */
export function https(url: string | undefined): URL | undefined {
	try {
		const parsed = url ? new URL(url) : undefined;

		return parsed?.protocol === 'https:' ? parsed : undefined;
	} catch {
		return undefined;
	}
}

/** What a plyr.fm track record plays: `audio` is its public file on plyr's CDN, missing when it's gated or has none. */
export type PlyrAudio = { audio?: string; artwork?: string };

/** What the `fm.plyr.track` record `value` plays, or null when it isn't one. */
export function plyrAudio(value: JsonObject): PlyrAudio | null {
	const parsed = recordSchema.safeParse(value);

	if (!parsed.success) return null;
	const { audioUrl, imageUrl, supportGate, audioSpace } = parsed.data;
	const file = supportGate == null && audioSpace == null ? https(audioUrl) : undefined;

	return { audio: file?.origin === AUDIO_ORIGIN ? file.href : undefined, artwork: https(imageUrl)?.href };
}

/**
 * plyr.fm's public API (https://api.plyr.fm/docs), asked on demand for what a track's record doesn't say: the record
 * of a track a mix links by its ID, and the ID plyr's own player takes for a track whose file isn't public. ID answers
 * are cached in memory for a few minutes. A failure reads as no answer, so the player falls back to the set's links.
 */
export class PlyrClient {
	private readonly cache = new Map<string, { at: number; value: number | null }>();

	constructor(
		private readonly logger: Logger,
		private readonly fetch: typeof globalThis.fetch = globalThis.fetch,
		private readonly now: () => number = Date.now
	) {}

	/** plyr.fm's ID of the track whose record is `uri` (an `at://` URI), or null when it has none or can't answer. */
	async id(uri: string): Promise<number | null> {
		const cached = this.cache.get(uri);

		if (cached && this.now() - cached.at < FRESH_MS) return cached.value;

		let value: number | null;

		try {
			value = (await this.get(`/tracks/by-uri?uri=${encodeURIComponent(uri)}`))?.legacy_id ?? null;
		} catch (error) {
			// Not cached, so the next play asks again.
			this.logger.warn("could not look up a plyr.fm track's ID", { err: error, uri });

			return null;
		}

		this.cache.set(uri, { at: this.now(), value });

		if (this.cache.size > CACHE_SIZE) this.cache.delete(this.cache.keys().next().value!);

		return value;
	}

	/**
	 * The record of the track whose ID is `id` (from its link, `https://plyr.fm/track/<id>`), or null when plyr.fm
	 * doesn't have it, hasn't written it yet, or can't answer. Asked when a mix links the track, so it isn't cached.
	 */
	async record(id: string): Promise<StrongRef | null> {
		try {
			return (await this.get(`/tracks/${encodeURIComponent(id)}`))?.record ?? null;
		} catch (error) {
			this.logger.warn("could not look up a plyr.fm track's record", { err: error, id });

			return null;
		}
	}

	/** A track as plyr.fm answers for it, or null for a 404 (and a 401 or 402, which a gated track can answer). */
	private async get(path: string): Promise<z.infer<typeof answerSchema> | null> {
		const response = await this.fetch(`${API}${path}`, {
			headers: { accept: 'application/json' },
			signal: AbortSignal.timeout(TIMEOUT_MS)
		});

		if ([401, 402, 404].includes(response.status)) return null;

		if (!response.ok) throw new Error(`plyr.fm ${path.split('?')[0]}: HTTP ${response.status}`);

		return answerSchema.parse(await response.json());
	}
}
