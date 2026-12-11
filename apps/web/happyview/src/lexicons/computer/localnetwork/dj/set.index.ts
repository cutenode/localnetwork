// Runs before HappyView stores a computer.localnetwork.dj.set event: every account's sets played on a YYYY-MM-DD day,
// with what the site shows of them and each named track's credits.
//
// Jetstream sends every account's sets, and all of them are kept, since anyone can come to be listed; the queries read
// only the directory's DJs' sets. What's kept is what the site shows: when and where the set was played, who with,
// where to listen (its links, and the record its recording plays from), and its tracklist as written (tempo, keys and
// transitions included), plus each named track's title, artists, IDs and start, with the key the support queries group
// a track by when it has no IDs. Its address, sources and createdAt are kept as written too, since locallibrary reads
// its own sets back through getRecords before replacing them, and keeps a set's first createdAt. HappyView keeps the
// event's CID either way.
//
// Strings the directory's views (lexicons/computer/localnetwork/directory/defs.json) take from a set are capped at
// dj.set's maxLength where it has one, so a longer one is left out here instead of failing every query that shows it.
//
// A set whose credits spend SET_WORK keeps how many of its tracks went unread, as uncountedTracks, and logs a warning.
import type { Event } from 'happyview:lexicons/computer.localnetwork.dj.set';
import log from 'internal.logging';
import { byteLength, compareBytes, musicBrainzId, normalizeName } from '../../../../lib/checks';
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

/** A name a credit gives, with its key. */
type Name = { artistName: string; key: string };

/** Whitespace as normalizeName() folds it, ASCII only, for a character class. */
const SPACES = ' \\t\\n\\v\\f\\r';

const SPACE = `[${SPACES}]`;

/**
 * Where a credit line names one artist after another, as loclib-model's artist_credits splits it: commas, semicolons
 * and featuring credits ("A, B feat. C", "A (ft. B)"). Each mark starts with a fixed character, so a credit without one
 * costs a check per character; the spaces and bracket before "feat." stay on the name before it, for TRIM.
 */
const CREDIT_MARKS = `[,;]|f(?<![0-9a-z]f)(?:eaturing|eat\\.?|t\\.?)${SPACE}+`;

/**
 * Where a collaboration's credit names one act after another: "A & B", "A x B", "A vs. B", "A and B", as loclib-model's
 * collab_parts splits them. Spaces before the one the mark starts with stay on the act before it, for TRIM.
 */
const COLLAB_MARKS = `${SPACE}(?:&|x|vs\\.?|and)${SPACE}+`;

// Case-insensitive without the u flag folds ASCII letters only, as normalizeName() lowers them. A run of marks cuts once.
const CREDITS = new RegExp(`(?:${CREDIT_MARKS})+`, 'gi');

const COLLAB = new RegExp(`(?:${COLLAB_MARKS})+`, 'gi');

const ACTS = new RegExp(`(?:${CREDIT_MARKS}|${COLLAB_MARKS})+`, 'gi');

/**
 * The most pieces of one credit that count, as many artists as the lexicon lets a track name: a credit line naming more
 * would take a 500-track set past the instruction limit, so acts after the 32nd don't tell its tracks apart.
 */
const MAX_PIECES = 32;

/**
 * How far into a credit line or name its marks are looked for, in UTF-16 code units: what runs on past it stays in the
 * last piece. QuickJS counts a pattern's steps against the instruction limit only past 10,000 in one exec(), which a
 * scan of 1,000 units stays under, where one of a 3,000-byte line without marks goes over on every track. Lines the
 * lexicon allows run longer only when they stack combining marks.
 */
const READ = 1000;

/**
 * The work one set's credits may take, in units of 10 to 13 instructions: finding a piece of a line costs 1, and reading
 * it as a name NAME_WORK more. However its lines run, the longest set the lexicon allows then stays under 650,000
 * instructions, and 500 tracks that credit three artists each take two fifths of it. The tracks after a set spends it
 * aren't named, so they don't count for anyone.
 */
const SET_WORK = 52_000;

/** What reading a piece of a line as a name costs, besides finding it. */
const NAME_WORK = 5;

/** What a set has left of SET_WORK. */
type Budget = { work: number };

/**
 * A piece of a credit without the spaces and brackets it starts and ends with, which aren't its name: in one exec(),
 * which costs a call where replace() costs a dozen, and in steps linear in its length.
 */
const TRIMMED = new RegExp(`^[${SPACES}()]*((?:[${SPACES}()]*[^${SPACES}()])*)`);

/** "and" or "&" opening a piece after the first: "A, B, and C" names C last. */
const JOINER = new RegExp(`^(?:and${SPACE}+)?(?:&${SPACE}+)?`, 'i');

/**
 * The first MAX_PIECES pieces of `credit` between the marks a global pattern finds in its first READ units, charged to
 * `budget`. exec() stops at the last piece that counts, where replace() would mark the whole credit: a line of short
 * names ("A, B, A, B...") has a mark every few bytes, and marking every one took a 500-track set past production's
 * limit. split() with a pattern costs more still, since it runs the pattern at every position.
 */
function piecesOf(credit: string, marks: RegExp, budget: Budget): string[] {
	const read = credit.slice(0, READ);
	const pieces: string[] = [];
	let from = 0;

	marks.lastIndex = 0;

	for (let mark = marks.exec(read); mark !== null; mark = marks.exec(read)) {
		pieces.push(credit.slice(from, mark.index));

		if (pieces.length === MAX_PIECES) break;
		from = marks.lastIndex;
	}

	if (pieces.length < MAX_PIECES) pieces.push(credit.slice(from));
	budget.work -= pieces.length;

	return pieces;
}

/**
 * The names among a credit's `pieces`, trimmed of spaces and brackets, with their keys by `keyOf`, without empty ones or
 * a repeated key, in order, charging each it reads to `budget`.
 */
function cut(pieces: string[], keyOf: (name: string) => string, budget: Budget): Name[] {
	const out: Name[] = [];
	const seen = new Set<string>();
	// A piece after the first seen before as written costs nothing more, however often a credit repeats it.
	const written = new Set<string>();

	for (let i = 0; i < pieces.length; i++) {
		const piece = pieces[i];

		if (i > 0) {
			if (written.has(piece)) continue;
			written.add(piece);
		}

		budget.work -= NAME_WORK;
		// Both patterns match at the start of any text, so exec() always finds them there.
		const trimmed = TRIMMED.exec(piece)?.[1] ?? '';
		const name = i === 0 ? trimmed : trimmed.slice(JOINER.exec(trimmed)?.[0].length);

		if (name === '') continue;
		const key = keyOf(name);

		if (seen.has(key)) continue;
		seen.add(key);
		out.push({ artistName: name, key });
	}

	return out;
}

/**
 * The acts `name` credits when it's a collaboration, each as an artist (a name and its key), or undefined when it names
 * one. The queries count it for each act only when one of them is credited alone somewhere (lib/supports.ts), so
 * "Chase & Status" stays one act.
 */
function parts(name: string, budget: Budget): Name[] | undefined {
	const pieces = piecesOf(name, COLLAB, budget);

	if (pieces.length < 2) return undefined;
	const acts = cut(pieces, normalizeName, budget);

	return acts.length < 2 ? undefined : acts;
}

/**
 * The artists a track credits: one by one (the first MAX_ARTISTS) as the writer told them apart, otherwise as its credit
 * line names them. One without a MusicBrainz ID (which says who they are) keeps the acts it could be a collaboration of.
 */
function credits(value: Fields, credit: string | undefined, budget: Budget): Credit[] {
	const out: Credit[] = [];

	for (const artist of isArray(value.artists) ? value.artists.slice(0, MAX_ARTISTS) : []) {
		if (!isObject(artist)) continue;
		const name = text(artist.artistName, 2560);

		if (name === undefined) continue;
		const key = normalizeName(name);
		const id = mbid(artist.artistMbId);

		if (names(key) && !PLACEHOLDER.has(id ?? ''))
			out.push({ artistName: name, artistMbId: id, key, parts: id === undefined ? parts(name, budget) : undefined });
	}

	const line = credit === undefined ? undefined : normalizeName(credit);

	if (out.length > 0 || credit === undefined || !names(line)) return out;

	for (const { artistName, key } of cut(piecesOf(credit, CREDITS, budget), normalizeName, budget).slice(0, MAX_ARTISTS))
		if (!PLACEHOLDER.has(key)) out.push({ artistName, key, parts: parts(artistName, budget) });

	return out;
}

/**
 * Every act a normalized credit line names, wherever it puts them, sorted: what a track without IDs is told apart by, so
 * "A & B", "B x A" and "B feat. A" credit one pair. Its pieces are normalized already, so each is its own key.
 */
const actsKey = (line: string, budget: Budget) =>
	cut(piecesOf(line, ACTS, budget), (name) => name, budget)
		.map((act) => act.key)
		.sort(compareBytes)
		.join(', ');

/** What the support queries need of a track, or undefined for one without a real title and artist to credit. */
function track(value: Json, budget: Budget): Kept | undefined {
	if (!isObject(value) || value.unidentified === true) return undefined;
	const title = text(value.trackName, 3000);
	const key = title === undefined ? undefined : normalizeName(title);

	if (!names(key)) return undefined;
	const credit = text(value.artist, 3000);
	const artists = credits(value, credit, budget);

	if (artists.length === 0) return undefined;
	const written = credit === undefined ? undefined : normalizeName(credit);
	// Without a credit line that names someone, the artists it names stand in for one, so two tracks with the same title
	// by different artists stay apart.
	const credited = names(written) ? written : artists.map((artist) => artist.key).join(', ');

	// Longer than a credit line can be, its acts would rarely fit a key (below), and reading them would cost a set more
	// than the instruction limit allows.
	if (credited.length > 3000) return undefined;
	const line = actsKey(credited, budget);

	// At most a credit line's length, so a track's id (supportedTrack's, at most 6006 bytes) fits its title too.
	if (text(line, 3000) === undefined) return undefined;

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
	const budget: Budget = { work: SET_WORK };
	let read = 0;

	for (; read < tracks.length && budget.work > 0; read++) {
		const kept = track(tracks[read], budget);

		if (kept) named.push(kept);
	}

	// The tracks after the set spent its work, which the charts and supports don't count.
	const uncounted = tracks.length - read;

	if (uncounted > 0)
		log.warn(`set ${uri} spent its credits' work: ${uncounted} tracks not counted`, {
			uri,
			uncountedTracks: uncounted
		});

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
		uncountedTracks: uncounted > 0 ? uncounted : undefined,
		location: address(value.location)
	};
}

export default async function handle(input: Event): Promise<Decision> {
	return skipOnError(input.uri, () => {
		if (input.action === 'delete') return true;

		return view(recordOf(input), input.uri);
	});
}
