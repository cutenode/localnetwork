// What the scripts for a DJ's track lists (dj.picks and dj.playlist) share. The lexicons say a track the DJ chose not to
// name is present, unidentified, so only its place is public. A writer that leaves its name or IDs in anyway would put
// them on the DJ's page, so each such track is kept as `{ unidentified: true }` and nothing more.
import { type Fields, isArray, isObject, type Kept, skip, text } from '../records';

/** A track as kept: as written, or only that it's unidentified. */
const kept = (track: Json): Json => (isObject(track) && track.unidentified === true ? { unidentified: true } : track);

/**
 * The record's tracks, each unidentified one cut to that, and its string fields `texts` (each at most its bytes, when
 * it has a max), or null (logging why) when it has no track list. An empty object stands for an empty list, as
 * records.ts says.
 */
export function trackList(record: Fields, uri: string, texts: { [field: string]: number | undefined }): Kept | null {
	const { tracks } = record;

	if (!isObject(tracks)) return skip(uri, 'no tracks');

	const fields = Object.entries(texts).map(([field, max]) => [field, text(record[field], max)]);

	return { tracks: isArray(tracks) ? tracks.map(kept) : [], ...Object.fromEntries(fields) };
}
