import { describe, expect, it } from 'vitest';
import { DEMO_DJ_PICKS, DEMO_DJ_PLAYLISTS, DEMO_DJ_PROFILE, DEMO_DJ_SETS } from '../../scripts/seed-data.ts';
import { countLabel, type DjSet, setPlace, trackBpm, trackTitle } from './dj.ts';
import { djPicksSchema, djPlaylistSchema, djProfileSchema, djSetSchema } from './dj-schema.ts';

describe('djProfileSchema', () => {
	it('reads a full profile as locallibrary publishes it', () => {
		const profile = djProfileSchema.parse(DEMO_DJ_PROFILE);

		expect(profile.sets).toEqual({ total: { atLeast: 40 }, since: 2016, medianTracks: 22 });
		expect(profile.genres?.map((genre) => genre.name)).toEqual(['techno', 'dub techno', 'hypnotic techno']);
		expect(profile.era).toEqual({ medianYear: 2021, recent: 35 });
	});

	it('reads a record an older locallibrary wrote, leaving out the sections it no longer publishes', () => {
		const older = {
			...DEMO_DJ_PROFILE,
			headline: 'Hypnotic techno',
			tags: [{ name: 'Mixes in key' }],
			tempo: { low: 126, high: 134, median: 130 },
			keys: { top: [{ key: '8A' }] },
			signature: [{ title: 'Night Bus', artist: 'Ferrule' }],
			style: { quantize: 'off' }
		};

		const profile = djProfileSchema.parse(older);

		expect(profile).toEqual(djProfileSchema.parse(DEMO_DJ_PROFILE));
		expect(Object.keys(profile)).not.toContain('tempo');
	});

	it('reads library stats, and a profile that counts the library for want of sets', () => {
		const profile = djProfileSchema.parse({ ...DEMO_DJ_PROFILE, basis: 'library' });

		expect(profile.basis).toBe('library');
		expect(profile.library).toEqual({ tracks: { atLeast: 3000 }, playlists: { count: 48 } });
	});

	it('reads the players they play on, and drops a malformed list of them', () => {
		expect(djProfileSchema.parse(DEMO_DJ_PROFILE).players).toEqual([{ model: 'CDJ-3000' }, { model: 'DJM-A9' }]);
		expect(djProfileSchema.parse({ ...DEMO_DJ_PROFILE, players: [{ model: '' }] }).players).toBeUndefined();
	});

	it('reads a profile counted from history lists, and drops a basis it does not know', () => {
		expect(djProfileSchema.parse({ ...DEMO_DJ_PROFILE, basis: 'history' }).basis).toBe('history');
		expect(djProfileSchema.parse({ ...DEMO_DJ_PROFILE, basis: 'sessions' }).basis).toBeUndefined();
	});

	it('drops a malformed section and keeps the rest', () => {
		const profile = djProfileSchema.parse({ ...DEMO_DJ_PROFILE, energy: { high: 'most' }, era: { recent: 140 } });

		expect(profile.energy).toBeUndefined();
		expect(profile.era).toBeUndefined();
		expect(profile.genres?.[0]).toEqual({ name: 'techno', share: 55 });
	});

	it('needs to know when it was made', () => {
		expect(djProfileSchema.safeParse({ headline: 'Techno' }).success).toBe(false);
	});
});

describe('djSetSchema', () => {
	it('reads a set and its address', () => {
		const set = djSetSchema.parse(DEMO_DJ_SETS[0]);

		expect(set.location).toMatchObject({ name: 'Halle Nord', locality: 'Berlin', country: 'DE' });
		expect(set.tracks).toHaveLength(5);
	});

	it('rejects a set without a proper date or tracks', () => {
		expect(djSetSchema.safeParse({ ...DEMO_DJ_SETS[0], date: 'last week' }).success).toBe(false);
		expect(djSetSchema.safeParse({ date: '2026-09-26' }).success).toBe(false);
	});

	it("keeps a track's IDs and artists, with MusicBrainz IDs as bare lowercase UUIDs", () => {
		const set = djSetSchema.parse({
			...DEMO_DJ_SETS[0],
			tracks: [
				{
					...DEMO_DJ_SETS[0].tracks[0],
					releaseMbId: 'not an id',
					artists: [{ artistName: 'Ferrule', artistMbId: '2A8E4F60-1C3B-4D7E-9A05-6B1F0C2D3E41' }]
				}
			]
		});

		expect(set.tracks[0]).toMatchObject({
			trackName: 'Night Bus',
			isrc: 'DEA622600101',
			recordingMbId: '6f1c2d84-3b9e-4c1a-9d57-0e2b8a4f7c31',
			artists: [{ artistName: 'Ferrule', artistMbId: '2a8e4f60-1c3b-4d7e-9a05-6b1f0c2d3e41' }]
		});
		expect(set.tracks[0].releaseMbId).toBeUndefined();
	});

	it('leaves out a link that isn’t a URL', () => {
		const set = djSetSchema.parse({ ...DEMO_DJ_SETS[2], links: [{ uri: 'not a url' }] });

		expect(set.links).toBeUndefined();
	});

	it('keeps the record its recording plays from, and leaves out one that isn’t an at:// URI', () => {
		const recording = { uri: 'at://did:plc:dj/fm.plyr.track/3m4n5o6p7q8r9', cid: 'bafyreie5737gdxlw' };

		expect(djSetSchema.parse({ ...DEMO_DJ_SETS[2], recording }).recording).toEqual(recording);
		expect(
			djSetSchema.parse({ ...DEMO_DJ_SETS[2], recording: { ...recording, uri: 'https://plyr.fm/track/1' } }).recording
		).toBeUndefined();
	});
});

describe('djPicksSchema and djPlaylistSchema', () => {
	const hidden = {
		trackName: 'Unreleased Dub',
		artist: 'Ferrule',
		isrc: 'DEA622600199',
		bpmCentis: 12400,
		unidentified: true
	};

	it('reads Picks and a shared playlist as locallibrary publishes them', () => {
		expect(djPicksSchema.parse(DEMO_DJ_PICKS).tracks[0]).toMatchObject({ trackName: 'Copper Wire', key: '7A' });
		expect(djPlaylistSchema.parse(DEMO_DJ_PLAYLISTS['3kwarmup00001']).name).toBe('Warm-up');
	});

	it('keeps nothing of a track the DJ chose not to name but that, whatever its writer left in', () => {
		expect(djPicksSchema.parse({ ...DEMO_DJ_PICKS, tracks: [hidden] }).tracks).toEqual([{ unidentified: true }]);
		expect(
			djPlaylistSchema.parse({ name: 'Peak', tracks: [hidden], createdAt: '2026-10-01T00:00:00Z' }).tracks
		).toEqual([{ unidentified: true }]);
	});

	it('needs a playlist to have a name', () => {
		expect(djPlaylistSchema.safeParse({ name: '', tracks: [], createdAt: '2026-10-01T00:00:00Z' }).success).toBe(false);
	});
});

describe('labels', () => {
	it('marks rounded counts', () => {
		expect(countLabel({ atLeast: 3000 })).toBe('3,000+');
		expect(countLabel({ count: 48 })).toBe('48');
		expect(countLabel(undefined)).toBeNull();
	});

	it('names where a set was without repeating itself', () => {
		const set = (value: Partial<Omit<DjSet, 'uri'>>) => ({
			...djSetSchema.parse({ date: '2026-09-26', tracks: [], ...value }),
			uri: 'at://x'
		});

		expect(setPlace(set({ venue: 'Halle Nord', location: { name: 'Halle Nord', locality: 'Berlin' } }))).toBe(
			'Halle Nord, Berlin'
		);
		expect(setPlace(set({ location: { locality: 'Berlin' } }))).toBe('Berlin');
		expect(setPlace(set({}))).toBeNull();
	});

	it('names a track by its title, Untitled without one, and Unreleased when the DJ chose not to name it', () => {
		expect(trackTitle({ trackName: 'Night Bus' })).toBe('Night Bus');
		expect(trackTitle({})).toBe('Untitled');
		expect(trackTitle({ trackName: 'Unreleased Dub', unidentified: true })).toBe('Unreleased');
	});

	it('shows a whole BPM without decimals', () => {
		expect(trackBpm(12800)).toBe('128');
		expect(trackBpm(12450)).toBe('124.5');
		expect(trackBpm(undefined)).toBeNull();
	});
});
