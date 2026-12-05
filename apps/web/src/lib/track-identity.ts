import { bareMbid } from './supports.ts';

/**
 * One key per track, the same one locallibrary works out (crates/loclib-model/src/identity.rs): the recording's
 * MusicBrainz ID, else its ISRC, else its artists and title (with what tells its version apart) normalized the way
 * teal.fm's ingester does, so our tracks and teal's group alike. Both copies are tested against
 * crates/loclib-model/src/identity/cases.json.
 */

/** What a track's key is worked out from, named as the track def and teal.fm's plays name them. */
export type TrackNames = {
	recordingMbId?: string;
	isrc?: string;
	/** The names its credit splits into, one by one. */
	artists: string[];
	trackName: string;
	trackDiscriminant?: string;
};

/**
 * A name as teal.fm compares it: accents taken off (NFD, then without U+0300 to U+036F), only letters, digits and
 * spaces kept, lowercased, and each run of whitespace one space.
 */
export function normalizeName(name: string): string {
	return name
		.normalize('NFD')
		.replace(/[̀-ͯ]/g, '')
		.normalize('NFC')
		.replace(/[^\p{Alphabetic}\p{N}\p{White_Space}]/gu, '')
		.toLowerCase()
		.split(/\p{White_Space}+/u)
		.filter(Boolean)
		.join(' ');
}

/**
 * Code point order, as Rust sorts strings. `<` compares UTF-16 units, which puts a character past U+FFFF before one
 * from U+E000 to U+FFFF, and the copies would then disagree.
 */
function byCodePoint(a: string, b: string): number {
	const [x, y] = [Array.from(a), Array.from(b)];

	for (let i = 0; i < Math.min(x.length, y.length); i++) {
		const diff = (x[i]?.codePointAt(0) ?? 0) - (y[i]?.codePointAt(0) ?? 0);

		if (diff !== 0) return diff;
	}

	return x.length - y.length;
}

/**
 * The key a track is known by everywhere: `mbid:<uuid>`, else `isrc:<ISRC>`, else `name:` and its normalized artists
 * (sorted, so their order doesn't count, a comma apart), title and discriminant, a newline apart. Undefined when none
 * of those identify it.
 */
export function trackKey(track: TrackNames): string | undefined {
	const id = track.recordingMbId === undefined ? undefined : bareMbid(track.recordingMbId);

	if (id !== undefined) return `mbid:${id}`;

	if (track.isrc !== undefined && /^[0-9A-Za-z]{12}$/.test(track.isrc)) return `isrc:${track.isrc.toUpperCase()}`;
	const title = normalizeName(track.trackName);
	const artists = track.artists.map(normalizeName).filter(Boolean);

	if (title === '' || artists.length === 0) return undefined;

	artists.sort(byCodePoint);

	return `name:${artists.join(',')}\n${title}\n${normalizeName(track.trackDiscriminant ?? '')}`;
}
