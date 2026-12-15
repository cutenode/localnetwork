// What chrome.storage.local holds when every list is full.
//
// The extension doesn't ask for unlimitedStorage, so local storage is
// QUOTA_BYTES (10 MB) for everything: the marks, the Manager's list, the
// artists list and the settings. Each list has a cap, and the caps are only
// safe together: raising one without lowering another can make a full set of
// lists that storage refuses. This holds them to a budget, from entries of
// ordinary length, measured the way Chrome counts them (each key plus its value
// as JSON).
import { describe, it, expect } from 'vitest';
import { MAX as ARTISTS_MAX, TRACKS_MAX, entryOf as artistOf } from '../src/tools/artists/artists.svelte.ts';
import { MAX as LISTED_MAX, entryOf as listedOf } from '../src/tools/manager/listed.svelte.ts';
import { DEFAULTS as SETTINGS } from '../src/lib/settings.svelte.ts';
import type { LocalArea } from '$lib/types';
import { knownDetails, listedEntry } from './helpers/state-fixtures.ts';

// Under chrome.storage.local.QUOTA_BYTES (10,485,760), with room left over for
// what isn't counted here.
const BUDGET = 9_000_000;

// Marks have no cap of their own: one is a few dozen bytes, and this many is
// a year of downloading.
const MARKS = 5000;

const ISO = '2026-09-08T12:00:00.000Z';

// SoundCloud paths and titles of ordinary length: an uploader's name in the
// path, and a title with a mix in brackets.
const uploader = (n: number) => `/an-artist-name-${n}`;

const path = (n: number, t: number) => `${uploader(n)}/a-track-title-${t}-original-mix`;

const title = (t: number) => `A Track Title ${t} (Original Mix)`;

const listed = Array.from({ length: LISTED_MAX }, (_, n) =>
	listedOf(
		listedEntry({
			permalink: path(n, n),
			title: title(n),
			artist: `An Artist Name ${n}`,
			artworkUrl: `https://i1.sndcdn.com/artworks-${'a'.repeat(16)}${n}-t120x120.jpg`,
			details: knownDetails({ permalink: path(n, n), purchaseUrl: `https://hypeddit.com/an-artist/${n}` }),
			from: 'A Playlist Somebody Made'
		})
	)
);

// As the store writes an artist: its profile goes to the session area instead.
const artists = Array.from({ length: ARTISTS_MAX }, (_, n) => ({
	...artistOf(
		{
			permalink: uploader(n),
			name: `An Artist Name ${n}`,
			tracks: Array.from({ length: TRACKS_MAX }, (_unused, t) => ({ permalink: path(n, t), title: title(t) }))
		},
		{ from: 'A Playlist Somebody Made' }
	),
	profile: null
}));

const marks = Object.fromEntries(Array.from({ length: MARKS }, (_, n) => [path(n, n), ISO]));

describe('local storage with every list full', () => {
	it('fits the budget', () => {
		const full: LocalArea = { listed, artists, downloaded: marks, settings: SETTINGS };

		const used = Object.entries(full).reduce(
			(sum, [key, value]) => sum + new TextEncoder().encode(key + JSON.stringify(value)).length,
			0
		);

		expect(used).toBeLessThanOrEqual(BUDGET);
	});
});
