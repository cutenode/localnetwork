// The artists tool's list: the uploaders behind the tracks somebody has
// added, kept for good.
//
// The same arrangement as the Manager's list (src/tools/manager/listed.svelte.ts)
// and for the same reasons: nothing goes onto it by itself, what is on it
// stays across openings of the popup, tabs and browser restarts until it is
// taken off, and it lives in chrome.storage.local beside the marks: what the
// tool knows, as against where somebody is in a piece of work, which is the
// session's. The exported state file carries it;
// state-transfer.ts reads this key directly, and test/consistency.test.ts
// checks the two agree on it.
//
// What an entry is: an artist as the panel lists one (the uploader's path,
// which is its identity; the name a page gave; the tracks that brought it in,
// so the row can say why it is here), plus what a SoundCloud tab loaded about
// the account (`profile`, see content.ts GET_ARTIST_PROFILES), and the two
// things the list itself knows: where the artist came in from, and when.
//
// The profile is the one part not kept for good. It is somebody else's
// account (their place, their bio, their links), so it lives in
// chrome.storage.session under PROFILES_KEY and is gone when the browser
// closes; the list in chrome.storage.local and the state file carry each
// entry with `profile: null`. Reopening the panel on a SoundCloud tab fills
// the profiles in again from what that tab has loaded.

import { isArtistPath } from './profiles.ts';
import { readAndFollow } from '$lib/follow';
import { storedList } from '$lib/stored';
import type { ArtistEntry, ArtistProfile, ProfileEntry, SavedArtistEntry } from '$lib/types';
import { fallback, z } from '$lib/zod';

/** The storage key. state-transfer.ts writes the same one; keep them in step. */
export const ARTISTS_KEY = 'artists';

/** The session area's key for the profiles, by artist path. */
export const PROFILES_KEY = 'artistProfiles';

// How many artists the list holds. A profile is a kilobyte or so (the bio is
// the bulk of it, and content.ts caps that), so two thousand of them is a
// couple of megabytes of the session area's 10 MB, beside the queue. Past it
// the list refuses rather than dropping the oldest, for the reason the
// Manager's does: these were put here on purpose, and the add says how many
// did not fit.
export const MAX = 2000;

// How many of an artist's tracks an entry remembers: enough to name what
// brought it in when the row is opened, and to find it by a title. Most of an
// entry is its tracks (about 110 bytes each), and the list is two thousand of
// them in local storage, so this is what keeps a full list of every kind under
// the 10 MB quota. test/storage-budget.test.ts holds the caps to that.
export const TRACKS_MAX = 20;

// How soon after a profile arrives the list is written back. Answers come in
// a few at a time while a lookup runs, and a write per answer would be a write
// of the whole list every few hundred milliseconds; a second's coalescing
// makes it one per burst. The panel flushes it when the lookup ends.
export const SAVE_DELAY_MS = 1000;

const Text = fallback(z.string(), '');

/** The tracks an artist is on the list for, as `{ permalink, title }`. */
const tracksOf = storedList(z.object({ permalink: z.string().check(z.minLength(1)), title: Text }));

/** Any object at all, which is as far as a stored profile is checked. */
const AnObject = z.looseObject({});

/** What SoundCloud said, a remembered failure, or null for nobody asked. */
const Profile = fallback(z.nullable(z.custom<ProfileEntry>((value) => AnObject.safeParse(value).success)), null);

/** Where an artist came in from, where it carries one already. */
const From = fallback(z.optional(z.string()), undefined);

/**
 * The fields of an artist the list keeps.
 *
 * `from` and `at` are the list's own two, given here for an artist a page
 * just handed over; an artist that carries them already was on a list
 * before (an entry out of an imported state file) and keeps its own.
 *
 * @param artist as artistsOf() shapes one, or an entry out of a file
 */
export const entryOf = (artist: SavedArtistEntry, { from = '', at = Date.now() } = {}): ArtistEntry => ({
	permalink: artist.permalink,
	name: Text.parse(artist.name),
	tracks: tracksOf(artist.tracks).slice(0, TRACKS_MAX),
	profile: Profile.parse(artist.profile),
	/** The page (or the list, or the queue) this artist was added from. */
	from: From.parse(artist.from) ?? from,
	/** When it was added, in milliseconds. */
	at: Number.isInteger(artist.at) ? artist.at! : at
});

/**
 * What is in storage, as a list, dropping anything that is not an entry.
 * An entry without an artist's path is not an entry: there would be nothing
 * to look up, nothing to tell it from another, and nothing to remove it by.
 */
const ArtistPathed = z.looseObject({ permalink: z.string().check(z.refine(isArtistPath)) });

export const listOf = storedList(z.custom<ArtistEntry>((item) => ArtistPathed.safeParse(item).success));

// Which of two answers about an artist to keep. A profile beats a remembered
// failure beats nobody having asked, and a whole profile beats one without
// its bio and links (a tab that only saw the artist's tracks); between two of
// a kind the newer wins.
export function betterProfile(held: ProfileEntry | null, fresh: ProfileEntry | null) {
	if (!fresh) return held;

	if (!held) return fresh;

	if (held.unavailable && !fresh.unavailable) return fresh;

	if (fresh.unavailable && !held.unavailable) return held;

	if (fresh.partial && !held.partial) return held;

	if (held.partial && !fresh.partial) return fresh;

	return (fresh.at ?? 0) >= (held.at ?? 0) ? fresh : held;
}

/** The session area's profiles, by path: anything that does not read as one is left out. */
const SessionProfiles = z.pipe(
	fallback(z.record(z.string(), Profile), {}),
	z.transform(
		(held) =>
			new Map(Object.entries(held).flatMap(([permalink, profile]) => (profile ? [[permalink, profile] as const] : [])))
	)
);

// What an entry becomes when the same artist is added again: the fresh name
// where the page gave one, the tracks of both (the ones already here first),
// the better of the two answers, and the *first* time and source.
const refresh = (held: ArtistEntry, fresh: ArtistEntry) => {
	const known = new Set(held.tracks.map((one) => one.permalink));
	const tracks = [...held.tracks, ...fresh.tracks.filter((one) => !known.has(one.permalink))];

	return {
		...fresh,
		name: fresh.name || held.name,
		tracks: tracks.slice(0, TRACKS_MAX),
		profile: betterProfile(held.profile, fresh.profile),
		from: held.from,
		at: held.at
	};
};

class Artists {
	/** In the order they were added. */
	#items: ArtistEntry[] = $state([]);

	#started = false;

	#saveTimer: ReturnType<typeof setTimeout> | null = null;

	get items() {
		return this.#items;
	}

	get count() {
		return this.#items.length;
	}

	/** The list as plain data, for the state file and for storage writes. */
	get entries() {
		return $state.snapshot(this.#items);
	}

	/** The pages the list was built from, in the order they were first added. */
	get sources() {
		return [...new Set(this.#items.map((item) => item.from).filter(Boolean))];
	}

	has(permalink: string) {
		return this.#items.some((item) => item.permalink === permalink);
	}

	/** Reads the list and keeps following it. Safe to call more than once. */
	async start() {
		if (this.#started) return;
		this.#started = true;

		try {
			await readAndFollow(
				async () => {
					const [stored, session] = await Promise.all([
						chrome.storage.local.get(ARTISTS_KEY),
						chrome.storage.session.get(PROFILES_KEY)
					]);

					const profiles = SessionProfiles.parse(session[PROFILES_KEY]);
					this.#items = listOf(stored[ARTISTS_KEY]).map((item) => ({
						...item,
						profile: profiles.get(item.permalink) ?? null
					}));
				},
				// Another window's popup, or an import, can move either under us.
				(changes, area) => {
					if (area === 'local' && changes[ARTISTS_KEY]) {
						const held = new Map(this.#items.map((item) => [item.permalink, item.profile]));
						this.#items = listOf(changes[ARTISTS_KEY].newValue).map((item) => ({
							...item,
							profile: held.get(item.permalink) ?? null
						}));
					}

					if (area === 'session' && changes[PROFILES_KEY]) {
						const profiles = SessionProfiles.parse(changes[PROFILES_KEY].newValue);
						this.#items = this.#items.map((item) => ({ ...item, profile: profiles.get(item.permalink) ?? null }));
					}
				}
			);
		} catch (_e) {
			// No storage to read (or none granted): the list starts empty, and an
			// add that storage refuses says so (see #write).
		}
	}

	/**
	 * Puts artists on the list, in one write however many there are.
	 *
	 * An artist already on it is not added twice: the entry takes the fresh
	 * name and the new tracks instead, and the better of the two answers.
	 *
	 * @param artists as artistsOf() shapes them, or entries out of a file
	 * @param options what to file the new ones under
	 * @returns how many were new, how many were already here, how many did not fit, and whether storage
	 *   took it. A refused write adds and refreshes nothing.
	 */
	async add(artists: SavedArtistEntry[], { from = '' } = {}) {
		const at = Date.now();
		// Plain Map and Set on purpose: local to this call, never read through
		// the markup, and a reactive one would cost a proxy per write.
		const held = new Map(this.#items.map((item) => [item.permalink, item]));
		const seen = new Set();
		let added = 0;
		let refreshed = 0;
		let refused = 0;

		for (const artist of artists) {
			if (!artist || !isArtistPath(artist.permalink)) continue;

			if (seen.has(artist.permalink)) continue;
			seen.add(artist.permalink);
			const fresh = entryOf(artist, { from, at });
			const known = held.get(artist.permalink);

			if (known) {
				held.set(artist.permalink, refresh(known, fresh));
				refreshed += 1;
				continue;
			}

			if (held.size >= MAX) {
				refused += 1;
				continue;
			}

			held.set(artist.permalink, fresh);
			added += 1;
		}

		const saved = (added === 0 && refreshed === 0) || (await this.#write([...held.values()]));

		return saved ? { added, refreshed, refused, saved } : { added: 0, refreshed: 0, refused, saved };
	}

	/**
	 * Makes the list exactly these artists, for an import asked to replace
	 * what is here (state-transfer.ts). The file's order is the list's; an
	 * artist the file names twice lands once; one past MAX is refused.
	 *
	 * @returns `added` is how many the list holds now, none where storage refused the write
	 */
	async replace(artists: SavedArtistEntry[]) {
		const at = Date.now();
		const held: Map<string, ArtistEntry> = new Map();
		let refused = 0;

		for (const artist of artists) {
			if (!artist || !isArtistPath(artist.permalink)) continue;
			const fresh = entryOf(artist, { at });
			const known = held.get(artist.permalink);

			if (known) {
				held.set(artist.permalink, refresh(known, fresh));
				continue;
			}

			if (held.size >= MAX) {
				refused += 1;
				continue;
			}

			held.set(artist.permalink, fresh);
		}

		const saved = await this.#write([...held.values()]);

		return { added: saved ? held.size : 0, refused, saved };
	}

	/**
	 * Takes in what a SoundCloud tab has loaded: a profile per artist it knows.
	 * Answers for artists not on the list are dropped. Each is stamped with the
	 * time it arrived, and kept only where it is the better answer (see
	 * betterProfile).
	 *
	 * Written back a moment later rather than at once (see SAVE_DELAY_MS);
	 * `flush()` writes it now.
	 *
	 * @returns how many entries took an answer
	 */
	learn(profiles: ArtistProfile[]) {
		let taken = 0;
		const at = Date.now();
		const answers: Map<string, ProfileEntry> = new Map();

		for (const profile of Array.isArray(profiles) ? profiles : []) {
			if (!profile || !isArtistPath(profile.permalink)) continue;
			answers.set(profile.permalink, { ...profile, at });
		}

		if (answers.size === 0) return 0;
		this.#items = this.#items.map((item) => {
			const answer = answers.get(item.permalink);
			const better = answer ? betterProfile(item.profile, answer) : item.profile;

			if (better === item.profile) return item;
			taken += 1;

			return { ...item, profile: better };
		});

		if (taken > 0) this.#scheduleSave();

		return taken;
	}

	/**
	 * Writes what `learn` has taken in, if a write is still pending. A refused one has nothing to say:
	 * the list is the one storage holds, and the profiles it would have kept stay on screen.
	 */
	async flush() {
		if (this.#saveTimer === null) return;
		clearTimeout(this.#saveTimer);
		this.#saveTimer = null;
		await this.#write(this.#items);
	}

	/** Takes a whole set of artists off the list in one write, and says whether storage took it. */
	removeMany(permalinks: string[]) {
		const gone = new Set(permalinks);

		return this.#write(this.#items.filter((item) => !gone.has(item.permalink)));
	}

	#scheduleSave() {
		if (this.#saveTimer !== null) return;
		this.#saveTimer = setTimeout(() => {
			this.#saveTimer = null;
			void this.#write(this.#items);
		}, SAVE_DELAY_MS);
	}

	// The list on screen is the list in storage: it is written back on every
	// change, and one storage refuses (a list that no longer fits) is taken back
	// off the screen too, for the caller to say so. The profiles go to the
	// session area and the list without them to the local one (see the top of
	// this file).
	/** @returns whether storage took the list */
	async #write(items: ArtistEntry[]) {
		const before = this.#items;
		// An entry saved under an earlier, higher TRACKS_MAX is cut down the next
		// time the list is written, rather than by a migration.
		this.#items = items.map((item) => ({ ...item, tracks: item.tracks.slice(0, TRACKS_MAX) }));
		const snapshot = $state.snapshot(this.#items);
		const profiles = snapshot.flatMap((item) => (item.profile ? [[item.permalink, item.profile]] : []));

		// The list first: it is the part that lasts, and a session area that will
		// not take the profiles (two thousand bios is a lot) must not cost it.
		try {
			await chrome.storage.local.set({ [ARTISTS_KEY]: snapshot.map((item) => ({ ...item, profile: null })) });
		} catch (_e) {
			this.#items = before;

			return false;
		}

		try {
			await chrome.storage.session.set({ [PROFILES_KEY]: Object.fromEntries(profiles) });
		} catch (_e) {
			// The profiles stay on screen for as long as the popup is open; asking again brings them back.
		}

		return true;
	}
}

export const artists = new Artists();
