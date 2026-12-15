// src/tools/artists/artists.svelte.ts: the artists tool's list, kept for good,
// and the profiles on it, kept for the browser session.
//
// The panel around it is tested in test/panels/artists.test.ts; what is here
// is the store's own rules: what an entry keeps, what happens when the same
// artist comes in twice, which of two answers about an artist wins, how what
// a tab loaded is folded in and written back, where each half is written, and
// what it does when storage will not take it.
import { afterEach, describe, it, expect, vi } from 'vitest';
import type { ProfileFailure, SavedArtistEntry } from '$lib/types';
import { flush } from '../helpers/flush.ts';
import { createChrome, holdNextRead, type ChromeMock } from '../helpers/chrome.ts';

declare const chrome: ChromeMock;

/** The list the running test started, whose pending save it writes before it ends. */
let started: { flush(): Promise<void> } | undefined;

// A fresh module graph each time, so the singleton starts empty.
async function freshArtists(storage = {}, session = {}) {
	vi.resetModules();
	globalThis.chrome = createChrome({ storage, session });
	const module = await import('../../src/tools/artists/artists.svelte.ts');
	await module.artists.start();
	started = module.artists;

	return module;
}

// A profile `learn` takes in is saved on a timer (SAVE_DELAY_MS), and the save
// writes through whatever `chrome` is global when it fires. Left pending under
// real timers, it fires a second later into a later test's store and puts
// this test's artists on that test's list.
afterEach(async () => {
	await started?.flush();
	started = undefined;
});

const stored = () => chrome.testStore('local').artists;

/** The profiles as the session area holds them, by artist path. */
const sessionProfiles = async () => (await chrome.storage.session.get('artistProfiles')).artistProfiles;

const NOW = Date.parse('2026-09-08T12:00:00Z');

const profile = (extra = {}) => ({
	id: 7,
	permalink: '/bicep',
	username: 'Bicep',
	fullName: '',
	city: 'Belfast',
	country: 'GB',
	followers: 10,
	trackCount: 1,
	verified: false,
	avatarUrl: '',
	bio: '',
	links: [],
	...extra
});

/** An artist as artistsOf() hands one over. */
const artist = (permalink: string, extra: Partial<SavedArtistEntry> = {}) => ({
	permalink,
	name: 'A',
	tracks: [{ permalink: `${permalink}/one`, title: 'One' }],
	...extra
});

describe('the list', () => {
	it('starts empty when storage holds nothing', async () => {
		const { artists } = await freshArtists();
		expect(artists.items).toEqual([]);
		expect(artists.count).toBe(0);
		expect(artists.sources).toEqual([]);
		expect(artists.has('/a')).toBe(false);
	});

	it('is read once, however many times it is started', async () => {
		const { artists } = await freshArtists();
		expect(chrome.storage.local.get).toHaveBeenCalledTimes(1);
		await artists.start();
		expect(chrome.storage.local.get).toHaveBeenCalledTimes(1);
	});

	it('keeps of an artist everything the panel draws a row from', async () => {
		const { artists } = await freshArtists();
		vi.setSystemTime(new Date(NOW));
		await artists.add([artist('/a', { profile: { ...profile(), at: NOW } })], { from: 'My Playlist' });

		const whole = {
			permalink: '/a',
			name: 'A',
			tracks: [{ permalink: '/a/one', title: 'One' }],
			profile: { ...profile(), at: NOW },
			from: 'My Playlist',
			at: NOW
		};

		expect(artists.entries).toEqual([whole]);
		expect(artists.sources).toEqual(['My Playlist']);
		// Somebody else's account is kept for the session only: the list that
		// lasts carries the entry without it.
		expect(stored()).toEqual([{ ...whole, profile: null }]);
		expect(await sessionProfiles()).toEqual({ '/a': { ...profile(), at: NOW } });
	});

	it('fills in what a source left out, without claiming anything about it', async () => {
		const { artists } = await freshArtists();
		await artists.add([{ permalink: '/a' }]);
		expect(stored()[0]).toMatchObject({ name: '', tracks: [], profile: null, from: '' });
	});

	it('keeps an entry’s own source and time, for one out of a file', async () => {
		const { artists } = await freshArtists();
		await artists.add([{ permalink: '/a', from: 'elsewhere', at: 5 }], { from: 'here' });
		expect(stored()[0]).toMatchObject({ from: 'elsewhere', at: 5 });
	});

	// One saved when an artist kept more tracks than it does now shrinks the
	// next time the list is written, with no migration of its own.
	it('cuts an entry saved with more tracks than it keeps now the next time it writes', async () => {
		const long = Array.from({ length: 50 }, (_, n) => ({ permalink: `/a/t${n}`, title: `T${n}` }));
		const { artists, TRACKS_MAX } = await freshArtists({ artists: [artist('/a', { tracks: long })] });
		expect(stored()[0].tracks).toHaveLength(50);
		await artists.add([artist('/b')]);
		expect(stored()[0].tracks).toEqual(long.slice(0, TRACKS_MAX));
		expect(artists.items[0].tracks).toHaveLength(TRACKS_MAX);
	});

	it('takes only what a track is, of an artist’s tracks, and at most TRACKS_MAX of them', async () => {
		const { artists, TRACKS_MAX } = await freshArtists();
		const tracks = Array.from({ length: 60 }, (_, n) => ({ permalink: `/a/t${n}`, title: n }));
		await artists.add([
			// @ts-expect-error -- a null, a track with no path, and titles that are numbers
			{ permalink: '/a', tracks: [null, { title: 'no path' }, { permalink: '' }, ...tracks] }
		]);
		expect(stored()[0].tracks).toHaveLength(TRACKS_MAX);
		expect(stored()[0].tracks[0]).toEqual({ permalink: '/a/t0', title: '' });
		// @ts-expect-error -- tracks and a profile that are neither
		await artists.add([{ permalink: '/b', tracks: 'nope', profile: 'nope' }]);
		expect(stored()[1]).toMatchObject({ tracks: [], profile: null });
	});

	it('skips what is not an artist, and counts what it did', async () => {
		const { artists } = await freshArtists();
		expect(
			// @ts-expect-error -- a null and an entry with no path among the artists
			await artists.add([null, {}, { permalink: '/a/b' }, artist('/a'), artist('/a'), artist('/b')])
		).toEqual({ added: 2, refreshed: 0, refused: 0, saved: true });
		expect(artists.count).toBe(2);
	});

	it('writes nothing for an add that adds nothing', async () => {
		const { artists } = await freshArtists();
		expect(await artists.add([])).toEqual({ added: 0, refreshed: 0, refused: 0, saved: true });
		expect(chrome.storage.local.set).not.toHaveBeenCalled();
	});

	it('refuses artists past the cap, and says how many', async () => {
		const { artists, MAX } = await freshArtists();
		const many = Array.from({ length: MAX + 2 }, (_, n) => artist(`/a${n}`));
		expect(await artists.add(many)).toEqual({ added: MAX, refreshed: 0, refused: 2, saved: true });
		// One already on the list still refreshes past the cap.
		expect(await artists.add([artist('/a0'), artist('/new')])).toEqual({
			added: 0,
			refreshed: 1,
			refused: 1,
			saved: true
		});
	});
});

describe('the same artist twice', () => {
	it('refreshes rather than duplicates: the fresh name, both sets of tracks, the first source', async () => {
		const { artists } = await freshArtists();
		vi.setSystemTime(new Date(NOW));
		await artists.add([artist('/a', { name: 'A' })], { from: 'first' });
		vi.setSystemTime(new Date(NOW + 1000));
		expect(
			await artists.add(
				[
					artist('/a', {
						name: 'A2',
						tracks: [
							{ permalink: '/a/one', title: 'One' },
							{ permalink: '/a/two', title: 'Two' }
						]
					})
				],
				{ from: 'second' }
			)
		).toEqual({ added: 0, refreshed: 1, refused: 0, saved: true });
		expect(stored()).toEqual([
			{
				permalink: '/a',
				name: 'A2',
				tracks: [
					{ permalink: '/a/one', title: 'One' },
					{ permalink: '/a/two', title: 'Two' }
				],
				profile: null,
				from: 'first',
				at: NOW
			}
		]);
	});

	it('keeps the name it had when the fresh sighting has none', async () => {
		const { artists } = await freshArtists();
		await artists.add([artist('/a', { name: 'A' })]);
		await artists.add([artist('/a', { name: '' })]);
		expect(stored()[0].name).toBe('A');
	});

	it('caps the tracks of both sightings together', async () => {
		const { artists, TRACKS_MAX } = await freshArtists();
		const some = (from: number) => Array.from({ length: 40 }, (_, n) => ({ permalink: `/a/t${from + n}`, title: '' }));
		await artists.add([artist('/a', { tracks: some(0) })]);
		await artists.add([artist('/a', { tracks: some(30) })]);
		expect(stored()[0].tracks).toHaveLength(TRACKS_MAX);
		expect(stored()[0].tracks[0].permalink).toBe('/a/t0');
	});

	it('keeps the better of two answers about the account', async () => {
		const { betterProfile } = await freshArtists();
		const known = { ...profile(), at: 2 };
		const failed: ProfileFailure = { unavailable: true, at: 5 };
		expect(betterProfile(null, null)).toBe(null);
		expect(betterProfile(known, null)).toBe(known);
		expect(betterProfile(null, known)).toBe(known);
		expect(betterProfile(failed, known)).toBe(known);
		expect(betterProfile(known, failed)).toBe(known);
		const newer = { ...profile(), at: 3 };
		expect(betterProfile(known, newer)).toBe(newer);
		expect(betterProfile(newer, known)).toBe(newer);
		// A profile a tab learned from a track alone has no bio or links, so a
		// whole one beats it whichever is newer, and either beats a failure.
		const partial = { ...profile(), partial: true as const, at: 9 };
		expect(betterProfile(known, partial)).toBe(known);
		expect(betterProfile(partial, known)).toBe(known);
		expect(betterProfile(failed, partial)).toBe(partial);
		const newerPartial = { ...partial, at: 10 };
		expect(betterProfile(partial, newerPartial)).toBe(newerPartial);
		// Two answers with no time at all: the fresh one, as a refresh should.
		const timeless = { ...profile() };
		// @ts-expect-error -- two profiles with no `at`, which a stored one always has
		expect(betterProfile(timeless, { ...profile(), city: 'x' })).toEqual({ ...profile(), city: 'x' });
	});

	it('takes a profile from a second sighting, and keeps one over a sighting with none', async () => {
		const { artists } = await freshArtists();
		await artists.add([artist('/a')]);
		await artists.add([artist('/a', { profile: { ...profile(), at: 1 } })]);
		expect(artists.items[0].profile).toEqual({ ...profile(), at: 1 });
		await artists.add([artist('/a')]);
		expect(artists.items[0].profile).toEqual({ ...profile(), at: 1 });
		expect(await sessionProfiles()).toEqual({ '/a': { ...profile(), at: 1 } });
	});
});

describe('what a tab has loaded', () => {
	it('is taken onto the entries it names, stamped with the time, and written a moment later', async () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date(NOW));
		const { artists, SAVE_DELAY_MS } = await freshArtists();
		await artists.add([artist('/a'), artist('/b'), artist('/c')]);
		chrome.storage.session.set.mockClear();

		expect(
			artists.learn([
				profile({ permalink: '/a' }),
				profile({ permalink: '/b', partial: true }),
				profile({ permalink: '/nobody' }),
				// @ts-expect-error -- a path that is not an artist's, answered with nothing
				{ permalink: '/a/b' },
				// @ts-expect-error -- no answer at all
				null
			])
		).toBe(2);
		expect(artists.items[0].profile).toEqual({ ...profile({ permalink: '/a' }), at: NOW });
		expect(artists.items[1].profile).toEqual({ ...profile({ permalink: '/b', partial: true }), at: NOW });
		expect(artists.items[2].profile).toBe(null);
		// In memory at once; in storage after the delay, and once, however many
		// answers land in it.
		expect(chrome.storage.session.set).not.toHaveBeenCalled();
		expect(artists.learn([profile({ permalink: '/c' })])).toBe(1);
		await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);
		expect(chrome.storage.session.set).toHaveBeenCalledTimes(1);
		expect(Object.keys((await sessionProfiles()) ?? {})).toEqual(['/a', '/b', '/c']);
		expect(stored().map((one) => one.profile)).toEqual([null, null, null]);
	});

	// Opening the panel on a page that shows only an artist's tracks must not
	// undo what their profile page loaded earlier in the session.
	it('keeps a whole profile over a later one without its bio and links, and takes a whole one over that', async () => {
		vi.setSystemTime(new Date(NOW));
		const { artists } = await freshArtists();
		await artists.add([artist('/a', { profile: { ...profile({ permalink: '/a', bio: 'hi' }), at: 1 } })]);

		expect(artists.learn([profile({ permalink: '/a', partial: true })])).toBe(0);
		expect(artists.items[0].profile).toEqual({ ...profile({ permalink: '/a', bio: 'hi' }), at: 1 });

		await artists.add([artist('/b', { profile: { ...profile({ permalink: '/b', partial: true }), at: 1 } })]);
		expect(artists.learn([profile({ permalink: '/b', bio: 'whole' })])).toBe(1);
		expect(artists.items[1].profile).toEqual({ ...profile({ permalink: '/b', bio: 'whole' }), at: NOW });
	});

	it('is written now when flushed, and flushing with nothing pending writes nothing', async () => {
		vi.useFakeTimers();
		const { artists } = await freshArtists();
		await artists.add([artist('/a')]);
		chrome.storage.session.set.mockClear();
		chrome.storage.local.set.mockClear();
		await artists.flush();
		expect(chrome.storage.session.set).not.toHaveBeenCalled();
		expect(chrome.storage.local.set).not.toHaveBeenCalled();

		artists.learn([profile({ permalink: '/a' })]);
		await artists.flush();
		expect(chrome.storage.session.set).toHaveBeenCalledTimes(1);
		expect(chrome.storage.local.set).toHaveBeenCalledTimes(1);
		expect(await sessionProfiles()).toMatchObject({ '/a': { permalink: '/a' } });
		// The timer went with the flush: nothing writes again later.
		await vi.advanceTimersByTimeAsync(5000);
		expect(chrome.storage.session.set).toHaveBeenCalledTimes(1);
	});

	it('takes nothing from an answer that names nobody on the list', async () => {
		const { artists } = await freshArtists();
		await artists.add([artist('/a')]);
		chrome.storage.local.set.mockClear();
		expect(artists.learn([profile({ permalink: '/zz' })])).toBe(0);
		// @ts-expect-error -- not a list of answers at all
		expect(artists.learn('nope')).toBe(0);
		await artists.flush();
		expect(chrome.storage.local.set).not.toHaveBeenCalled();
	});
});

describe('taking artists off', () => {
	it('removes a whole set in one write', async () => {
		const { artists } = await freshArtists();
		await artists.add([artist('/a'), artist('/b'), artist('/c')]);
		chrome.storage.local.set.mockClear();
		await artists.removeMany(['/a', '/c', '/nobody']);
		expect(chrome.storage.local.set).toHaveBeenCalledTimes(1);
		expect(stored().map((one) => one.permalink)).toEqual(['/b']);
	});
});

describe('replacing the list', () => {
	it('makes it exactly the file’s, once per artist, cut off at the cap', async () => {
		const { artists, MAX } = await freshArtists({ artists: [artist('/gone')] });
		const many = Array.from({ length: MAX + 1 }, (_, n) => artist(`/a${n}`, { from: 'file', at: 1 }));
		// @ts-expect-error -- a null among the file's artists
		expect(await artists.replace([null, { permalink: 'bad' }, ...many, artist('/a0', { name: 'again' })])).toEqual({
			added: MAX,
			refused: 1,
			saved: true
		});
		expect(artists.has('/gone')).toBe(false);
		expect(stored()[0]).toMatchObject({ permalink: '/a0', name: 'again', from: 'file', at: 1 });
	});

	it('empties the list for a file with none', async () => {
		const { artists } = await freshArtists({ artists: [artist('/gone')] });
		expect(await artists.replace([])).toEqual({ added: 0, refused: 0, saved: true });
		expect(stored()).toEqual([]);
	});
});

describe('what storage holds', () => {
	it('is read as the list, dropping whatever is not an artist', async () => {
		const { artists, listOf } = await freshArtists({
			artists: [artist('/a'), null, 'x', { permalink: '/a/b' }, { name: 'no path' }, artist('/b')]
		});

		expect(artists.items.map((one) => one.permalink)).toEqual(['/a', '/b']);
		expect(listOf('nope')).toEqual([]);
	});

	it('puts the session’s profiles onto the list it reads, skipping what is not one', async () => {
		const { artists } = await freshArtists(
			{ artists: [artist('/a'), artist('/b'), artist('/c')] },
			{ artistProfiles: { '/a': { ...profile({ permalink: '/a' }), at: 1 }, '/b': 'nope', '/nobody': { at: 1 } } }
		);

		expect(artists.items.map((one) => one.profile)).toEqual([{ ...profile({ permalink: '/a' }), at: 1 }, null, null]);
		// Reading writes nothing back.
		expect(chrome.storage.local.set).not.toHaveBeenCalled();
		expect(chrome.storage.session.set).not.toHaveBeenCalled();
	});

	it('reads a session area holding something other than profiles as none', async () => {
		const { artists } = await freshArtists({ artists: [artist('/a')] }, { artistProfiles: 'nope' });
		expect(artists.items[0].profile).toBe(null);
	});

	// An older version kept the profiles in the local area, for good. They are
	// not this version's to show: the worker takes them off on install
	// (old-profiles.ts), and until it has, the list reads as if it had.
	it('shows none of the profiles an older version left in the local area', async () => {
		const sessions = { ...profile({ permalink: '/b', city: 'Derry' }), at: 2 };

		const { artists } = await freshArtists(
			{
				artists: [
					artist('/a', { profile: { ...profile({ permalink: '/a' }), at: 1 } }),
					artist('/b', { profile: { ...profile(), at: 1 } })
				]
			},
			{ artistProfiles: { '/b': sessions } }
		);

		expect(artists.items.map((one) => one.profile)).toEqual([null, sessions]);
		expect(chrome.storage.local.set).not.toHaveBeenCalled();
	});

	it('follows another context’s write, and ignores the rest', async () => {
		const { artists } = await freshArtists();
		chrome.testEmitStorageChange({ artists: { newValue: [artist('/a')] } }, 'local');
		expect(artists.items.map((one) => one.permalink)).toEqual(['/a']);
		chrome.testEmitStorageChange({ artists: { newValue: [artist('/b')] } }, 'session');
		chrome.testEmitStorageChange({ artistProfiles: { newValue: { '/a': { ...profile(), at: 1 } } } }, 'local');
		chrome.testEmitStorageChange({ listed: { newValue: [] } }, 'local');
		expect(artists.items.map((one) => one.permalink)).toEqual(['/a']);
		expect(artists.items[0].profile).toBe(null);
	});

	// Another popup writes the list without profiles, as every write does; the
	// profiles this one holds stay on the entries the new list still has, and
	// one the written list itself carries is not taken from the local area.
	it('keeps the profiles it holds when the list changes elsewhere', async () => {
		const held = { ...profile({ permalink: '/a' }), at: 1 };
		const { artists } = await freshArtists({ artists: [artist('/a')] }, { artistProfiles: { '/a': held } });
		chrome.testEmitStorageChange(
			{
				artists: {
					newValue: [artist('/a', { profile: null }), artist('/b', { profile: { ...profile(), at: 2 } })]
				}
			},
			'local'
		);
		expect(artists.items.map((one) => [one.permalink, one.profile])).toEqual([
			['/a', held],
			['/b', null]
		]);
	});

	it('takes the session’s profiles when they change elsewhere, and drops the ones it no longer has', async () => {
		const first = { ...profile({ permalink: '/a' }), at: 1 };

		const { artists } = await freshArtists(
			{ artists: [artist('/a'), artist('/b')] },
			{ artistProfiles: { '/a': first } }
		);

		const fresh = { ...profile({ permalink: '/b' }), at: 2 };
		chrome.testEmitStorageChange({ artistProfiles: { newValue: { '/b': fresh } } }, 'session');
		expect(artists.items.map((one) => one.profile)).toEqual([null, fresh]);
		// Removed altogether, as closing the browser does.
		chrome.testEmitStorageChange({ artistProfiles: { oldValue: { '/b': fresh } } }, 'session');
		expect(artists.items.map((one) => one.profile)).toEqual([null, null]);
	});

	it('starts empty, and follows nothing, when storage cannot be read', async () => {
		vi.resetModules();
		globalThis.chrome = createChrome();
		chrome.storage.local.get.mockRejectedValue(new Error('no storage'));
		const { artists } = await import('../../src/tools/artists/artists.svelte.ts');
		await artists.start();
		expect(artists.items).toEqual([]);
		chrome.testEmitStorageChange({ artists: { newValue: [artist('/a')] } });
		expect(artists.items).toEqual([]);
		await artists.add([artist('/b')]);
		expect(artists.count).toBe(1);
	});

	// Another window's popup adding to the list while the first read is out.
	it('keeps a change made while it was still reading', async () => {
		vi.resetModules();
		globalThis.chrome = createChrome();
		const { reached, release } = holdNextRead(chrome);
		const { artists } = await import('../../src/tools/artists/artists.svelte.ts');
		const starting = artists.start();
		await reached;
		await chrome.storage.local.set({ artists: [artist('/a')] });
		await flush();
		release();
		await starting;
		expect(artists.items.map((entry) => entry.permalink)).toEqual(['/a']);
	});

	// The list on screen is the list in storage: a write storage refuses (a
	// list that no longer fits) is taken back, and counted as nothing.
	it('takes back what storage refuses, and says so', async () => {
		const { artists } = await freshArtists({ artists: [artist('/a')] });
		chrome.storage.local.set.mockRejectedValue(new Error('QUOTA_BYTES quota exceeded'));

		expect(await artists.add([artist('/b')])).toEqual({ added: 0, refreshed: 0, refused: 0, saved: false });
		expect(await artists.replace([artist('/c')])).toEqual({ added: 0, refused: 0, saved: false });
		expect(await artists.removeMany(['/a'])).toBe(false);
		expect(artists.items.map((entry) => entry.permalink)).toEqual(['/a']);
		expect(stored()?.map((entry) => entry.permalink)).toEqual(['/a']);
	});

	// The list is what lasts; a session area too full for the profiles must not
	// cost it.
	it('keeps the list in local storage when the session area refuses the profiles', async () => {
		const { artists } = await freshArtists();
		chrome.storage.session.set.mockRejectedValue(new Error('QUOTA_BYTES quota exceeded'));
		await artists.add([artist('/a')]);
		await flush();
		expect(stored()?.map((entry) => entry.permalink)).toEqual(['/a']);
	});
});
