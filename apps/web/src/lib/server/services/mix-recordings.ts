import { plyrTrackId } from '#lib/mix/links.ts';
import { PLYR_TRACK } from '#lib/mix/source.ts';
import type { Mix, PerformerSection, StrongRef } from '#lib/types.ts';
import { parsePublicRecordUri } from '../atproto/spaces';
import { CID } from '../http';
import type { PlyrClient } from '../plyr';

/** Whether `ref` is an `fm.plyr.track` in the repo of one of `dids`. */
const isTheirTrack = (ref: StrongRef, dids: string[]) => {
	const parts = parsePublicRecordUri(ref.uri);

	return parts?.collection === PLYR_TRACK && dids.includes(parts.did) && CID.test(ref.cid);
};

/**
 * Sets each mix's `recording` before `performer` is saved: for a mix whose link is a plyr.fm track, the track's
 * `fm.plyr.track` record, when it's in the repo of one of `dids` (the DJ, or a project's managers), so the DJ hosts
 * the audio. A link `published` already has keeps its recording, pinned to that version like a linked set, so plyr.fm
 * is only asked about new links. Any other mix, or one plyr.fm can't answer for, has none and plays its link. A
 * recording the caller passes is ignored, since it's only ever worked out here.
 */
export async function withRecordings(
	performer: PerformerSection,
	published: PerformerSection | undefined,
	dids: string[],
	plyr: Pick<PlyrClient, 'record'> | undefined
): Promise<PerformerSection> {
	if (!performer.mixes) return performer;

	const recordingOf = async (url: string): Promise<StrongRef | undefined> => {
		const kept = published?.mixes?.find((mix) => mix.url === url)?.recording;

		if (kept) return isTheirTrack(kept, dids) ? kept : undefined;
		const id = plyrTrackId(url);
		const found = id && plyr ? await plyr.record(id) : null;

		return found && isTheirTrack(found, dids) ? found : undefined;
	};

	const mixes = await Promise.all(
		performer.mixes.map(async ({ recording: _ignored, ...mix }): Promise<Mix> => {
			const recording = await recordingOf(mix.url);

			return recording ? { ...mix, recording } : mix;
		})
	);

	return { ...performer, mixes };
}
