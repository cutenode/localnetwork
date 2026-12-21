import { z } from 'zod';
import type { DjSet } from '#lib/dj.ts';
import { djSetSchema } from '#lib/dj-schema.ts';
import { plyrTrackId } from '#lib/mix/links.ts';
import { linkSources, PLYR_TRACK, type PlayerSource, preferred } from '#lib/mix/source.ts';
import { COLLECTION } from '#lib/nsid.ts';
import type { Flags, Mix, StrongRef } from '#lib/types.ts';
import { parsePublicRecordUri } from '../atproto/spaces';
import { RECORDING_MAX_BYTES, RECORDING_TYPES } from '../audio';
import type { IndexedRepo } from '../happyview/indexed';
import type { Logger } from '../logger';
import { https, type PlyrClient, plyrAudio } from '../plyr';

/**
 * How long a lookup the audio route makes is reused. A playing <audio> asks for a new range on every seek, and each
 * would otherwise list the account's recordings again.
 */
const FRESH_MS = 60_000;

const CACHE_SIZE = 500;

/** Pages of an account's recordings the audio route reads, 100 to a page. */
const RECORDING_PAGES = 5;

/**
 * The part of a `computer.localnetwork.dj.recording` the site reads: its audio, of a type and size the lexicon takes,
 * and its cover art, shown as a plyr.fm track's is.
 * The player reads how long it plays from the audio itself, so a record without `duration` plays the same.
 */
const recordingSchema = z.object({
	audioBlob: z.object({
		$type: z.literal('blob'),
		ref: z.object({ $link: z.string() }),
		// The audio route sends it as the Content-Type, so it's a bare type and nothing more.
		mimeType: z
			.string()
			.regex(/^[\w.+-]+\/[\w.+-]+$/)
			.refine((mime) => RECORDING_TYPES.matches({ mime })),
		size: z.number().int().min(1).max(RECORDING_MAX_BYTES)
	}),
	imageUrl: z.string().optional()
});

/** A recording's audio blob as its record declares it, which the audio route serves by. */
export type RecordingAudio = { mimeType: string; size: number };

/** A small in-memory cache with a lifetime, dropping the oldest entry past its size. */
class Recent<T> {
	private readonly entries = new Map<string, { at: number; value: T }>();

	constructor(private readonly now: () => number) {}

	async get(key: string, load: () => Promise<T>): Promise<T> {
		const cached = this.entries.get(key);

		if (cached && this.now() - cached.at < FRESH_MS) return cached.value;
		const value = await load();
		this.entries.set(key, { at: this.now(), value });

		if (this.entries.size > CACHE_SIZE) this.entries.delete(this.entries.keys().next().value!);

		return value;
	}
}

/**
 * Where a set's recording plays, decided when someone presses Play: its `recording` record (an `fm.plyr.track`, whose
 * file plays from plyr's CDN, or a `computer.localnetwork.dj.recording` on the DJ's PDS, served by /media/audio), then
 * its links. Records are read through HappyView, which reads an `fm.plyr.track` from the DJ's PDS (lib/pds.ts there).
 * Recordings on a PDS play only for active accounts that perform here (a listed DJ, a DJ with a space of their own, or
 * their managers), since the site streams their bytes, and not at all while pauseRecordingStream is on, which leaves
 * the set's links to play.
 */
export class RecordingService {
	private readonly performers: Recent<boolean>;

	private readonly audios: Recent<RecordingAudio | null>;

	constructor(
		private readonly repos: IndexedRepo,
		private readonly plyr: PlyrClient,
		/** Whether the account is active and performs here. */
		private readonly performs: (did: string) => Promise<boolean>,
		private readonly logger: Logger,
		now: () => number = Date.now
	) {
		this.performers = new Recent(now);
		this.audios = new Recent(now);
	}

	/** A DJ's set as HappyView has it, or null when it doesn't (or it doesn't parse). */
	async set(did: string, rkey: string): Promise<DjSet | null> {
		// A route's DID and record key go to HappyView only once they make an at:// URI.
		if (!parsePublicRecordUri(`at://${did}/${COLLECTION.djSet}/${rkey}`)) return null;
		const record = await this.repos.getRecord(did, COLLECTION.djSet, rkey);

		if (!record) return null;
		const parsed = djSetSchema.safeParse(record.value);

		return parsed.success ? { ...parsed.data, uri: record.uri } : null;
	}

	/**
	 * What a set plays: its recording record, then its links, audio first. `flags` is the request's, for
	 * pauseRecordingStream.
	 */
	async source(set: Pick<DjSet, 'recording' | 'links'>, flags: Flags): Promise<PlayerSource | null> {
		const recording = set.recording ? await this.recording(set.recording, flags, set.links) : null;

		return preferred([recording, ...linkSources(set.links)]);
	}

	/**
	 * What a mix on a profile plays: its own recording record, then its linked set's recording or links, else the mix's
	 * own link. Never rejects, since the mix's page streams it. `flags` is the request's, for pauseRecordingStream.
	 */
	async forMix(mix: Pick<Mix, 'url' | 'set' | 'recording'>, flags: Flags): Promise<PlayerSource | null> {
		const own = linkSources([{ uri: mix.url }]);

		try {
			const recording = mix.recording ? await this.recording(mix.recording, flags, [{ uri: mix.url }]) : null;
			const ref = mix.set && parsePublicRecordUri(mix.set.uri);
			const set = ref && ref.collection === COLLECTION.djSet ? await this.set(ref.did, ref.rkey) : null;

			return preferred([recording, set && (await this.source(set, flags)), ...own]);
		} catch (error) {
			this.logger.warn("could not find a mix's linked recording", {
				err: error,
				recording: mix.recording?.uri,
				set: mix.set?.uri
			});

			return preferred(own);
		}
	}

	/** The audio of an indexed recording of `did` whose blob is `cid`, or null when there's none the site serves. */
	audio(did: string, cid: string): Promise<RecordingAudio | null> {
		return this.audios.get(`${did} ${cid}`, async () => {
			if (!(await this.isPerformer(did))) return null;
			const records = await this.repos.listAll(did, COLLECTION.djRecording, { pages: RECORDING_PAGES });

			for (const record of records) {
				const parsed = recordingSchema.safeParse(record.value);

				if (parsed.success && parsed.data.audioBlob.ref.$link === cid)
					return { mimeType: parsed.data.audioBlob.mimeType, size: parsed.data.audioBlob.size };
			}

			return null;
		});
	}

	/** What the recording `ref` plays. `links` are the set's or mix's, where a plyr.fm track's page may be. */
	private async recording(ref: StrongRef, flags: Flags, links: { uri: string }[] = []): Promise<PlayerSource | null> {
		const { uri } = ref;
		const parts = parsePublicRecordUri(uri);

		if (parts?.collection === PLYR_TRACK) return this.plyrTrack(ref, links);

		if (parts?.collection !== COLLECTION.djRecording) return null;

		// Only a recording on a PDS streams through the site; plyr.fm's play from plyr's CDN.
		if (flags.pauseRecordingStream) {
			this.logger.info('recording stream paused', { recording: uri, flag: 'pauseRecordingStream' });

			return null;
		}

		return this.pdsRecording(parts.did, uri);
	}

	/**
	 * A plyr.fm track, read from the DJ's own `fm.plyr.track` record at the version `ref` pins: its file on plyr's CDN,
	 * or plyr's own player when the file isn't public, which only plyr.fm can give the track's ID for.
	 */
	private async plyrTrack(ref: StrongRef, links: { uri: string }[]): Promise<PlayerSource | null> {
		const record = (await this.repos.getRecords([ref.uri])).get(ref.uri);
		const track = record?.cid === ref.cid ? plyrAudio(record.value) : null;

		if (!track) return null;

		if (track.audio) {
			const link = links.find(({ uri }) => plyrTrackId(uri))?.uri;

			return { kind: 'audio', src: track.audio, from: 'plyr.fm', artwork: track.artwork, link };
		}

		const id = await this.plyr.id(ref.uri);

		return id === null
			? null
			: {
					kind: 'embed',
					src: `https://plyr.fm/embed/track/${id}`,
					platform: 'plyr.fm',
					link: `https://plyr.fm/track/${id}`
				};
	}

	private async pdsRecording(did: string, uri: string): Promise<PlayerSource | null> {
		const record = (await this.repos.getRecords([uri])).get(uri);
		const parsed = record && recordingSchema.safeParse(record.value);

		if (!parsed?.success) return null;

		if (!(await this.isPerformer(did))) return null;

		const { audioBlob, imageUrl } = parsed.data;

		return {
			kind: 'audio',
			src: `/media/audio/${did}/${audioBlob.ref.$link}`,
			from: 'pds',
			artwork: https(imageUrl)?.href
		};
	}

	/** Whether `did` is active and performs here. A directory that can't say reads as no, and isn't remembered. */
	private async isPerformer(did: string): Promise<boolean> {
		try {
			return await this.performers.get(did, () => this.performs(did));
		} catch (error) {
			this.logger.warn('could not check whether an account performs here', { err: error, did });

			return false;
		}
	}
}
