// Runs before HappyView stores a computer.localnetwork.dj.set event: every account's sets played on a YYYY-MM-DD day,
// with what the site shows of them and each named track's credits.
//
// Jetstream sends every account's sets, and all of them are kept, since anyone can come to manage a project; the
// queries read only managers' sets. What's kept is what the site shows: when and where the set was played, who with,
// where to listen (its links, and the record its recording plays from), and its tracklist as written (tempo, keys and
// transitions included), plus each named track's title, artists, IDs and start, with the key the support queries group
// a track by when it has no IDs. Its address, sources and createdAt are kept as written too, since locallibrary reads
// its own sets back through getRecords before replacing them, and keeps a set's first createdAt. HappyView keeps the
// event's CID either way.
//
// Strings the directory's views (lexicons/computer/localnetwork/directory/defs.json) take from a set are capped at
// dj.set's maxLength where it has one, so a longer one is left out here instead of failing every query that shows it.
import type { Event } from 'happyview:lexicons/computer.localnetwork.dj.set';
import { byteLength, musicBrainzId, normalizeName } from '../../../../lib/checks';
import { skipOnError } from '../../../../lib/record-scripts/skip';
import {
	type Decision,
	type Fields,
	isArray,
	isInteger,
	isObject,
	type Kept,
	recordOf,
	skip,
	text
} from '../../../../lib/records';

const ADDRESS = 'community.lexicon.location.address';

/**
 * Credits that name nobody: what taggers write for an unreleased or unknown track, and MusicBrainz's own Various Artists
 * and [unknown] artists. A track credited only to these isn't counted for anyone.
 */
const PLACEHOLDER = new Set([
	'id',
	'id - id',
	'unknown',
	'unknown artist',
	'[unknown]',
	'various artists',
	'89ad4ac3-39f7-470e-963a-56509c546377',
	'125ec42a-7229-4250-afc5-e057484327fe'
]);

/**
 * The most artists of one track the charts credit. The lexicon lets a track name 32, and crediting all of them on every
 * track of a 500-track set would take this script too close to HappyView's instruction limit.
 */
const MAX_ARTISTS = 8;

/** Whether a normalized name names someone. */
const names = (key: string | undefined): key is string => key !== undefined && key !== '' && !PLACEHOLDER.has(key);

/** A MusicBrainz ID in `value`, when it's a string that holds one. */
const mbid = (value: Json | undefined) => {
	const id = text(value);

	return id === undefined ? undefined : musicBrainzId(id);
};

/** An ISRC in `value`, in capitals, when it's a string that is one. */
const isrc = (value: Json | undefined) => {
	const code = text(value);

	return code !== undefined && /^[0-9A-Za-z]{12}$/.test(code) ? code.toUpperCase() : undefined;
};

/** A list's items: an array's, and none for an object, which passes as an empty list. */
const items = (value: Json[] | Fields): Json[] => (isArray(value) ? value : []);

/** An artist a track credits, with the key the support queries group it by. */
type Credit = Kept & { key: string };

/**
 * The artists a track credits: one by one (the first MAX_ARTISTS) when the writer told them apart, otherwise its whole
 * credit as one.
 */
function credits(value: Fields, credit: string | undefined): Credit[] {
	const out: Credit[] = [];

	for (const artist of isArray(value.artists) ? value.artists.slice(0, MAX_ARTISTS) : []) {
		if (!isObject(artist)) continue;
		const name = text(artist.artistName, 2560);

		if (name === undefined) continue;
		const key = normalizeName(name);
		const id = mbid(artist.artistMbId);

		if (names(key) && !PLACEHOLDER.has(id ?? '')) out.push({ artistName: name, artistMbId: id, key });
	}

	const key = credit === undefined ? undefined : normalizeName(credit);

	if (out.length === 0 && names(key)) out.push({ artistName: credit, key });

	return out;
}

/** What the support queries need of a track, or undefined for one without a real title and artist to credit. */
function track(value: Json): Kept | undefined {
	if (!isObject(value) || value.unidentified === true) return undefined;
	const title = text(value.title, 3000);
	const key = title === undefined ? undefined : normalizeName(title);

	if (!names(key)) return undefined;
	const credit = text(value.artist, 3000);
	const artists = credits(value, credit);

	if (artists.length === 0) return undefined;
	let line = credit === undefined ? undefined : normalizeName(credit);

	// Without a credit line that names someone, the artists it names stand in for one, so two tracks with the same title
	// by different artists stay apart.
	if (!names(line)) {
		line = artists.map((artist) => artist.key).join(', ');

		// At most a credit line's length, so a track's id (supportedTrack's, at most 6006 bytes) fits its title too.
		if (text(line, 3000) === undefined) return undefined;
	}

	const start = value.startSeconds;

	return {
		title,
		artist: credit,
		artists,
		recordingMbId: mbid(value.recordingMbId),
		isrc: isrc(value.isrc),
		startSeconds: isInteger(start) && start >= 0 ? start : undefined,
		// A newline can't survive normalizeName(), so it can't be part of either half.
		key: `${line}\n${key}`
	};
}

/**
 * `place` when it's an address the directory's views can show as written: every field it has a string, a country of 2
 * to 10 bytes, and a locality of at most 1000.
 */
function address(place: Json | undefined): Json | undefined {
	if (!isObject(place) || place.$type !== ADDRESS) return undefined;
	const country = text(place.country, 10);

	if (country === undefined || byteLength(country) < 2) return undefined;

	if (place.locality !== undefined && text(place.locality, 1000) === undefined) return undefined;

	for (const field of ['region', 'street', 'postalCode', 'name'])
		if (place[field] !== undefined && text(place[field]) === undefined) return undefined;

	return place;
}

/**
 * The directory's setView of the record, minus its URI and CID, with what the DJ sets block shows besides and its named
 * tracks, or null, logging why it can't be one.
 */
function view(value: Fields, uri: string): Kept | null {
	const date = text(value.date);

	if (!(date !== undefined && /^\d{4}-\d\d-\d\d$/.test(date) && isObject(value.tracks)))
		return skip(uri, 'bad date or tracks');
	const tracks = items(value.tracks);
	const named: Kept[] = [];

	for (const item of tracks) {
		const kept = track(item);

		if (kept) named.push(kept);
	}

	// The app reads the lists and the recording leniently, a section at a time, so they're kept as written.
	const asWritten = (field: Json | undefined) => (isObject(field) ? items(field) : undefined);

	return {
		date,
		title: text(value.title, 1000),
		kind: text(value.kind, 640),
		venue: text(value.venue, 1000),
		trackCount: tracks.length,
		tracks,
		playedWith: asWritten(value.playedWith),
		links: asWritten(value.links),
		recording: isObject(value.recording) ? value.recording : undefined,
		sources: asWritten(value.sources),
		event: text(value.event),
		createdAt: text(value.createdAt),
		namedTracks: named,
		location: address(value.location)
	};
}

export default async function handle(input: Event): Promise<Decision> {
	return skipOnError(input.uri, () => {
		if (input.action === 'delete') return true;

		return view(recordOf(input), input.uri);
	});
}
