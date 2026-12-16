import { describe, expect, it } from 'internal.test';
import { deliver, type JsonObject, mistyped, property } from '../../../../lib/record-testing';

const SET = 'computer.localnetwork.dj.set';

const createdAt = '2026-10-01T00:00:00.000Z';

/** A valid set, with `fields` over the defaults. */
const setRecord = (fields: JsonObject = {}): JsonObject => ({
	date: '2026-01-01',
	tracks: [{ trackName: 'One', artist: 'A' }, { unidentified: true }],
	createdAt,
	...fields
});

let played = 0;

/** Delivers `did`'s set with `fields` over the defaults, at a key of its own; answers with what was kept. */
async function publishSet(fields: JsonObject = {}, did = 'did:plc:dj'): Promise<Json> {
	played += 1;

	return (await deliver(SET, did, `3s${String(played).padStart(11, '0')}`, setRecord(fields))).kept;
}

/** An address in Germany. */
const address = (locality: string): JsonObject => ({
	$type: 'community.lexicon.location.address',
	country: 'DE',
	locality
});

/** A MusicBrainz ID that's easy to tell apart in a test. */
const mbid = (n: number) => `bead0000-cafe-4000-8000-${String(n).padStart(12, '0')}`;

/** `bytes` bytes of text. */
const long = (bytes: number) => 'x'.repeat(bytes);

describe('dj.set record script', () => {
	it("should keep every account's sets with what the site shows, and each named track's credits", async () => {
		// Arrange
		const location = { ...address('Berlin'), street: 'Köpenicker' };

		// Act
		const kept = await publishSet(
			{
				title: 'Closing',
				kind: 'club',
				venue: 'Tresor',
				location,
				sources: [{ kind: 'history' }],
				recording: { uri: 'at://did:plc:dj/fm.plyr.track/one', cid: 'bafyreie5737gdxlw' },
				notes: 'not in the lexicon'
			},
			'did:plc:nobody'
		);

		// Assert
		expect(kept).toEqual({
			date: '2026-01-01',
			title: 'Closing',
			kind: 'club',
			venue: 'Tresor',
			location,
			trackCount: 2,
			tracks: [{ trackName: 'One', artist: 'A' }, { unidentified: true }],
			recording: { uri: 'at://did:plc:dj/fm.plyr.track/one', cid: 'bafyreie5737gdxlw' },
			sources: [{ kind: 'history' }],
			createdAt,
			namedTracks: [{ title: 'One', artist: 'A', artists: [{ artistName: 'A', key: 'a' }], key: 'a\none' }]
		});
	});

	it('should skip a set not played on a YYYY-MM-DD day, or without a tracklist', async () => {
		// Act
		const kept = [
			await publishSet({ date: 20260101 }),
			await publishSet({ date: '2026-9-1' }),
			await publishSet({ tracks: 'One' })
		];

		// Assert
		expect(kept).toEqual([null, null, null]);
	});

	it('should keep the tracklist, people, links, recording, sources and address as written', async () => {
		// Arrange
		const tracks: Json[] = [
			{
				trackName: 'One',
				artist: 'A',
				recordingMbId: `mbid:${mbid(1)}`,
				bpmCentis: 12_800,
				key: '8A',
				startSeconds: 0
			},
			{ unidentified: true, bpmCentis: 13_000, key: '9A', transitionIn: { technique: 'blend', harmony: 'adjacent' } }
		];

		const written = {
			tracks,
			playedWith: [{ name: 'Two Rooms' }],
			playedAs: ['at://did:plc:partner/computer.localnetwork.profile/self'],
			links: [{ uri: 'https://mixes.test/one', name: 'Mixcloud' }],
			recording: { uri: 'at://did:plc:dj/fm.plyr.track/one', cid: 'bafyreie5737gdxlw' },
			event: 'at://did:plc:dj/community.lexicon.calendar.event/one',
			sources: [{ kind: 'history' }],
			location: address('Berlin')
		};

		// Act
		const kept = await publishSet(written);

		// Assert
		expect(kept).toMatchObject({ ...written, trackCount: 2 });
	});

	it("should leave out strings longer than the directory's views allow, so the queries that show them still answer", async () => {
		// Act
		const kept = await publishSet({
			title: long(1001),
			kind: long(641),
			venue: 'Tresor',
			location: { ...address('Berlin'), locality: long(1001) },
			tracks: [
				{ trackName: long(3001), artist: 'A' },
				{ trackName: 'Credit', artist: long(3001) },
				{ trackName: 'Names', artists: [{ artistName: long(2561) }, { artistName: 'B' }] },
				{ trackName: 'Pair', artists: [{ artistName: long(2000) }, { artistName: 'y'.repeat(2000) }] },
				{ trackName: 'Kept', artist: 'C' }
			]
		});

		// Assert
		expect(kept).toMatchObject({
			trackCount: 5,
			namedTracks: [
				{ title: 'Names', artists: [{ artistName: 'B' }] },
				{ title: 'Kept', artists: [{ artistName: 'C' }] }
			]
		});
		expect(['title', 'kind', 'location'].filter((field) => has(kept, field))).toEqual([]);
	});

	it('should measure those strings in UTF-8 bytes, as the lexicons do', async () => {
		// Act
		const kept = await publishSet({ title: 'ä'.repeat(500), venue: 'ä'.repeat(501) });

		// Assert
		expect([has(kept, 'title'), has(kept, 'venue')]).toEqual([true, false]);
	});

	it("should leave out an address the set views can't show", async () => {
		// Act
		const kept = [];

		for (const location of [
			{ ...address('Berlin'), region: 5 },
			{ ...address('Berlin'), street: null },
			{ ...address('Berlin'), country: 'D' },
			{ ...address('Berlin'), country: 'DEUTSCHLAND' },
			{ ...address('Berlin'), country: 49 },
			{ ...address('Berlin'), locality: null },
			{ ...address('Berlin'), name: ['Tresor'] },
			{ ...address('Berlin'), postalCode: {} },
			{ ...address('Berlin'), $type: 'other.place' },
			'Berlin'
		])
			kept.push(await publishSet({ location }));

		const region = await publishSet({ location: { ...address('Berlin'), region: 'Berlin' } });
		const countryOnly = await publishSet({ location: { $type: 'community.lexicon.location.address', country: 'DE' } });

		// Assert
		expect(kept.map((set) => has(set, 'location'))).toEqual(kept.map(() => false));
		expect({ region, countryOnly }).toMatchObject({
			region: { location: { ...address('Berlin'), region: 'Berlin' } },
			countryOnly: { location: { country: 'DE' } }
		});
	});

	it("shouldn't credit placeholders, or tracks only placeholders are credited for", async () => {
		// Act
		const kept = await publishSet({
			tracks: [
				{ trackName: 'ID', artist: 'Ferrule' },
				{ trackName: 'Night Bus', artist: 'ID - ID' },
				{ trackName: 'Signal', artist: 'Unknown Artist' },
				{ trackName: 'Hidden', artist: 'Ferrule', unidentified: true },
				{
					trackName: 'Compiled',
					artist: 'Various Artists',
					artists: [
						{ artistName: 'Various Artists', artistMbId: '89ad4ac3-39f7-470e-963a-56509c546377' },
						{ artistName: 'Someone', artistMbId: '125ec42a-7229-4250-afc5-e057484327fe' },
						{ artistName: 'Two Rooms' }
					]
				}
			]
		});

		// Assert
		expect(kept).toMatchObject({
			namedTracks: [
				{ title: 'Compiled', artists: [{ artistName: 'Two Rooms', key: 'two rooms' }], key: 'two rooms\ncompiled' }
			]
		});
	});

	it('should key a track without a credit line by the artists it names, so same-titled tracks stay apart', async () => {
		// Act
		const kept = await publishSet({
			tracks: [
				{ trackName: 'Intro', artists: [{ artistName: 'Ferrule' }, { artistName: 'Guest' }] },
				{ trackName: 'Intro', artists: [{ artistName: 'Two Rooms' }] }
			]
		});

		// Assert
		expect(kept).toMatchObject({
			namedTracks: [{ key: 'ferrule, guest\nintro' }, { key: 'two rooms\nintro' }]
		});
	});

	it('should credit each name a credit line gives, with the acts a collaboration could be', async () => {
		// Act
		const kept = await publishSet({
			tracks: [
				{ trackName: 'Grime', artist: 'Kano, Ghetts, and Skepta' },
				{ trackName: 'Guest', artist: 'Status x Madeon (feat. Kano); kano' },
				{
					trackName: 'Named',
					artist: 'Chase & Status',
					artists: [{ artistName: 'Chase & Status', artistMbId: mbid(1) }]
				},
				{ trackName: 'Night', artist: 'ID, Ferrule' },
				{ trackName: 'Craft', artist: 'Aircraft feat.Two' },
				{ trackName: 'Twice', artist: 'Kano & kano' }
			]
		});

		// Assert
		expect(kept).toMatchObject({
			namedTracks: [
				{
					artists: [
						{ artistName: 'Kano', key: 'kano' },
						{ artistName: 'Ghetts', key: 'ghetts' },
						{ artistName: 'Skepta', key: 'skepta' }
					],
					key: 'ghetts, kano, skepta\ngrime'
				},
				{
					artists: [
						{
							artistName: 'Status x Madeon',
							key: 'status x madeon',
							parts: [
								{ artistName: 'Status', key: 'status' },
								{ artistName: 'Madeon', key: 'madeon' }
							]
						},
						{ artistName: 'Kano', key: 'kano' }
					],
					key: 'kano, madeon, status\nguest'
				},
				{ artists: [{ artistName: 'Chase & Status', artistMbId: mbid(1), key: 'chase & status' }] },
				{ artists: [{ artistName: 'Ferrule', key: 'ferrule' }], key: 'ferrule, id\nnight' },
				{ artists: [{ artistName: 'Aircraft feat.Two', key: 'aircraft feat.two' }] },
				{ artists: [{ artistName: 'Kano & kano', key: 'kano & kano' }], key: 'kano\ntwice' }
			]
		});
		// An MBID says who a collaboration is, and an act twice over isn't two, so neither is cut.
		const json = JSON.stringify(kept);
		expect(json.includes('"parts":[{"artistName":"Chase"') || json.includes('"parts":[{"artistName":"Kano"')).toBe(
			false
		);
	});

	it('should key a track by its acts in any order, so a collaboration and its featuring credit are one track', async () => {
		// Act
		const kept = await publishSet({
			tracks: [
				{ trackName: 'Together', artist: 'Ninajirachi & Porter Robinson' },
				{ trackName: 'Together', artist: 'Porter Robinson x NINAJIRACHI' },
				{ trackName: 'Together', artist: 'Porter Robinson feat. Ninajirachi' },
				{ trackName: 'Together', artists: [{ artistName: 'Porter Robinson' }, { artistName: 'Ninajirachi' }] }
			]
		});

		// Assert
		expect(kept).toMatchObject({
			namedTracks: Array.from({ length: 4 }, () => ({ key: 'ninajirachi, porter robinson\ntogether' }))
		});
	});

	it('should split the longest credit lines across the longest set, within the limit', async () => {
		// Arrange: a name, a featuring credit and a collaboration over and over, at the most bytes a credit holds.
		const credit = `${'Ab feat. Cd & '.repeat(213)}Ab`;
		const tracks = Array.from({ length: 500 }, (_, i) => ({ trackName: `Track ${i}`, artist: credit }));

		// Act
		const kept = await publishSet({ tracks });

		// Assert
		expect(kept).toMatchObject({
			trackCount: 500,
			namedTracks: tracks.map(({ trackName }) => ({
				artists: [{ artistName: 'Ab' }, { artistName: 'Cd & Ab' }],
				key: `ab, cd\n${trackName.toLowerCase()}`
			}))
		});
	});

	it("should stop at a credit line's 32nd name, so a line of short names across the longest set stays within the limit", async () => {
		// Arrange: a mark every other byte, at the most bytes a credit holds.
		const credit = `${'A,B,'.repeat(749)}A`;
		const tracks = Array.from({ length: 500 }, (_, i) => ({ trackName: `Track ${i}`, artist: credit }));

		// Act
		const kept = await publishSet({ tracks });

		// Assert
		expect(kept).toMatchObject({
			trackCount: 500,
			namedTracks: tracks.map(({ trackName }) => ({
				artists: [
					{ artistName: 'A', key: 'a' },
					{ artistName: 'B', key: 'b' }
				],
				key: `a, b\n${trackName.toLowerCase()}`
			}))
		});
	});

	it('should name every track of the longest set when each credits a few artists', async () => {
		// Arrange
		const tracks = Array.from({ length: 500 }, (_, i) => ({ trackName: 'Run', artist: `A${i} & B${i} feat. C${i}` }));

		// Act
		const kept = await publishSet({ tracks });

		// Assert
		expect(kept).toMatchObject({
			namedTracks: tracks.map((_, i): JsonObject => ({
				artists: [
					{ artistName: `A${i} & B${i}`, parts: [{ artistName: `A${i}` }, { artistName: `B${i}` }] },
					{ artistName: `C${i}` }
				],
				key: `a${i}, b${i}, c${i}\nrun`
			}))
		});
	});

	it('should name tracks of distinct 40-act credit lines until the set spends its work, within the limit', async () => {
		// Arrange
		const acts = (i: number) => Array.from({ length: 40 }, (_, j) => `Act ${i}-${j}`);
		const tracks = Array.from({ length: 500 }, (_, i) => ({ trackName: `Track ${i}`, artist: acts(i).join(', ') }));

		// Act
		const kept = await publishSet({ tracks });

		// Assert: 392 of the set's 52,000 a track, 32 pieces of each line read twice and 8 of them for collaborations.
		expect(kept).toMatchObject({
			trackCount: 500,
			uncountedTracks: 367,
			namedTracks: tracks.slice(0, 133).map(({ trackName }, i) => ({
				title: trackName,
				artists: acts(i)
					.slice(0, 8)
					.map((artistName) => ({ artistName }))
			}))
		});
	});

	it('should name tracks of distinct long acts until the set spends its work, within the limit', async () => {
		// Arrange: 40 acts of 80 bytes a line, cut at the most bytes a credit holds.
		const credit = (i: number) =>
			Array.from({ length: 40 }, (_, j) => `${i} ${j} ${'Long Name '.repeat(7)}`)
				.join(', ')
				.slice(0, 3000);

		const tracks = Array.from({ length: 500 }, (_, i) => ({ trackName: `Track ${i}`, artist: credit(i) }));

		// Act
		const kept = await publishSet({ tracks });

		// Assert: 13 pieces of each line in its first 1,000 characters, the last running on to its end.
		expect(kept).toMatchObject({
			trackCount: 500,
			uncountedTracks: 183,
			namedTracks: tracks.slice(0, 317).map((_, i) => ({
				artists: Array.from({ length: 8 }, (__, j) => ({ artistName: `${i} ${j} ${'Long Name '.repeat(6)}Long Name` }))
			}))
		});
	});

	it('should name tracks of eight collaborations of distinct acts until the set spends its work, within the limit', async () => {
		// Arrange
		const artists = (i: number) =>
			Array.from({ length: 8 }, (_, j) => ({
				artistName: Array.from({ length: 8 }, (__, k) => `A${i}-${j}-${k}`).join(' & ')
			}));

		const tracks = Array.from({ length: 500 }, (_, i) => ({ trackName: `Track ${i}`, artists: artists(i) }));

		// Act
		const kept = await publishSet({ tracks });

		// Assert
		expect(kept).toMatchObject({
			trackCount: 500,
			uncountedTracks: 409,
			namedTracks: tracks.slice(0, 91).map((_, i) => ({
				artists: artists(i).map(({ artistName }) => ({
					artistName,
					parts: artistName.split(' & ').map((act) => ({ artistName: act }))
				}))
			}))
		});
	});

	it('should credit a 3,000-byte credit line without marks as one artist across the longest set, within the limit', async () => {
		// Arrange: one with nothing but letters, and one that nearly marks every other byte (" f", but no "feat.").
		const credits = [long(3000), `a${' f'.repeat(1499)}z`];
		const tracks = Array.from({ length: 500 }, (_, i) => ({ trackName: `Track ${i}`, artist: credits[i % 2] }));

		// Act
		const kept = await publishSet({ tracks });

		// Assert
		expect(kept).toMatchObject({
			trackCount: 500,
			namedTracks: tracks.map(({ artist }) => ({ artists: [{ artistName: artist }] }))
		});
	});

	it("should look for marks in a credit line's first 1,000 characters only", async () => {
		// Act
		const kept = await publishSet({
			tracks: [
				{ trackName: 'Late', artist: `${long(990)}, A, B` },
				{ trackName: 'Past', artist: `${long(1000)}, B` }
			]
		});

		// Assert
		expect(kept).toMatchObject({
			namedTracks: [
				{ artists: [{ artistName: long(990) }, { artistName: 'A' }, { artistName: 'B' }] },
				{ artists: [{ artistName: `${long(1000)}, B` }] }
			]
		});
	});

	it("should leave out a track whose artists' keys run past a credit line's length, across the longest set", async () => {
		// Arrange
		const artists = (i: number) => Array.from({ length: 8 }, (_, j) => ({ artistName: `${i}-${j} ${long(2500)}` }));
		const tracks = Array.from({ length: 500 }, (_, i) => ({ trackName: `Track ${i}`, artists: artists(i) }));

		// Act
		const kept = await publishSet({ tracks });

		// Assert
		expect(kept).toMatchObject({ trackCount: 500, namedTracks: [] });
	});

	it('should key names in lowercase with their spaces evened out, lowering ASCII letters only', async () => {
		// Act
		const kept = await publishSet({
			tracks: [
				{ trackName: '  Night\t Bus ', artist: 'FERRULE ' },
				{ trackName: 'Äther', artist: 'Ö' }
			]
		});

		// Assert
		expect(kept).toMatchObject({ namedTracks: [{ key: 'ferrule\nnight bus' }, { key: 'Ö\nÄther' }] });
	});

	it('should keep IDs in one form: MusicBrainz IDs as bare lowercase UUIDs, and ISRCs in capitals', async () => {
		// Act
		const kept = await publishSet({
			tracks: [
				{
					trackName: 'Glow',
					artist: 'Two Rooms',
					artists: [{ artistName: 'Two Rooms', artistMbId: `MBID:${mbid(9).toUpperCase()}` }],
					recordingMbId: `mbid:${mbid(1)}`,
					isrc: 'nla112600087',
					startSeconds: 300
				},
				{ trackName: 'Late', artist: 'Two Rooms', recordingMbId: 'not an id', isrc: 'NLA1126', startSeconds: -1 }
			]
		});

		// Assert
		expect(kept).toMatchObject({
			namedTracks: [
				{
					title: 'Glow',
					artist: 'Two Rooms',
					artists: [{ artistName: 'Two Rooms', artistMbId: mbid(9), key: 'two rooms' }],
					recordingMbId: mbid(1),
					isrc: 'NLA112600087',
					startSeconds: 300,
					key: 'two rooms\nglow'
				},
				{
					title: 'Late',
					artist: 'Two Rooms',
					artists: [{ artistName: 'Two Rooms', key: 'two rooms' }],
					key: 'two rooms\nlate'
				}
			]
		});
	});

	it('should remove a deleted set', async () => {
		// Arrange
		await deliver(SET, 'did:plc:dj', '3kgone', setRecord());

		// Act
		const { kept } = await deliver(SET, 'did:plc:dj', '3kgone', null);

		// Assert
		expect(kept).toBeNull();
	});

	it('should credit the first eight artists of a track, so the longest set the lexicon allows stays under the limit', async () => {
		// Arrange
		const artists = Array.from({ length: 32 }, (_, i) => ({ artistName: `Artist ${i}`, artistMbId: mbid(i) }));
		const tracks = Array.from({ length: 500 }, (_, i) => ({ trackName: `Track ${i}`, artists }));
		const credited = artists.slice(0, 8).map((artist) => ({ ...artist, key: artist.artistName.toLowerCase() }));

		// Act
		const kept = await publishSet({ tracks });

		// Assert
		expect(kept).toMatchObject({
			trackCount: 500,
			namedTracks: tracks.map(({ trackName }) => ({ title: trackName, artists: credited }))
		});
	});

	it('should credit names that alternate capitals with accents across the longest set, within the limit', async () => {
		// Arrange: every capital a run of its own, with combining marks between, at the most graphemes the lexicon allows; a
		// title and credit at the most bytes, too.
		const artists = Array.from({ length: 8 }, () => ({ artistName: `0${'A\u0301'.repeat(255)}` }));
		const credit = 'A\u20d0\u20d0\u20d0'.repeat(300);
		const tracks = Array.from({ length: 500 }, () => ({ trackName: credit, artist: credit, artists }));
		const key = `0${'a\u0301'.repeat(255)}`;

		// Act
		const kept = await publishSet({ tracks });

		// Assert
		expect(kept).toMatchObject({
			trackCount: 500,
			namedTracks: tracks.map(() => ({ artists: Array.from({ length: 8 }, () => ({ key })) }))
		});
	});

	it('should fold the whitespace in names that alternate words and spaces across the longest set, within the limit', async () => {
		// Arrange: a run of whitespace every other grapheme in every artist, and the longest run a title or credit holds.
		const artists = Array.from({ length: 8 }, () => ({ artistName: 'A '.repeat(128) }));
		const credit = `A\t${' '.repeat(297)}B`;
		const tracks = Array.from({ length: 500 }, () => ({ trackName: credit, artist: credit, artists }));
		const key = 'a '.repeat(127) + 'a';

		// Act
		const kept = await publishSet({ tracks });

		// Assert
		expect(kept).toMatchObject({
			trackCount: 500,
			namedTracks: tracks.map(() => ({ key: 'a b\na b', artists: Array.from({ length: 8 }, () => ({ key })) }))
		});
	});

	it('should never fail, and keep every field of the type its lexicon gives it', async () => {
		// Act
		const kept = await property(
			521,
			SET,
			() =>
				setRecord({
					title: 'Closing',
					kind: 'club',
					venue: 'Tresor',
					location: address('Berlin'),
					playedWith: [{ name: 'Two Rooms' }],
					playedAs: ['at://did:plc:partner/computer.localnetwork.profile/self'],
					links: [{ uri: 'https://mixes.test/one', name: 'Mixcloud' }],
					recording: { uri: 'at://did:plc:dj/fm.plyr.track/one', cid: 'bafyreie5737gdxlw' },
					event: 'at://did:plc:dj/community.lexicon.calendar.event/one',
					sources: [{ kind: 'history' }],
					tracks: [
						{ trackName: 'One', artist: 'A', artists: [{ artistName: 'A', artistMbId: mbid(1) }], startSeconds: 0 },
						{ trackName: 'Two', artists: [{ artistName: 'B' }], isrc: 'NLA112600087' }
					]
				}),
			{ authors: ['did:plc:dj', 'did:plc:nobody'], rkeys: ['3kprop1', '3kprop2'] },
			(stored, given) =>
				expect(
					mistyped(
						stored,
						given,
						{
							date: 'string',
							title: 'string',
							kind: 'string',
							venue: 'string',
							location: 'object',
							event: 'string',
							createdAt: 'string',
							trackCount: 'integer',
							tracks: 'array',
							playedWith: 'array',
							playedAs: 'array',
							links: 'array',
							recording: 'object',
							sources: 'array',
							namedTracks: 'array'
						},
						['recording']
					)
				).toEqual([])
		);

		// Assert
		expect(kept > 0).toBe(true);
	});
});

// Helpers

/** Whether the stored record `kept` has `field`. */
const has = (kept: Json, field: string) => Object.keys(kept ?? {}).includes(field);
