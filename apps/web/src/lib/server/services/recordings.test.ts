import { cidForLex } from '@atproto/lex-cbor';
import { jsonToLex } from '@atproto/lex-json';
import { describe, expect, it } from 'vitest';
import { COLLECTION } from '#lib/nsid.ts';
import { flagsOff } from '#lib/testing/flags.ts';
import type { JsonRecord } from '../atproto/repo-client';
import { HappyViewClient } from '../happyview/client';
import { IndexedRepo } from '../happyview/indexed';
import { silentLogger } from '../logger';
import { PlyrClient } from '../plyr';
import { FakeHappyView } from '../testing/happyview';
import { RecordingService } from './recordings';

const DJ = 'did:plc:dj';

const STRANGER = 'did:plc:stranger';

const AUDIO_CID = 'bafkreigtpuhqv5ggwnsphu54sjzurjztcspl4xp2t7wcaudioaudioaudio';

const PLYR_URI = `at://${DJ}/fm.plyr.track/3plyr`;

/** The version of the DJ's plyr.fm track their PDS has, which every recording here points at. */
const PLYR_CID = 'bafyreidhpz44xek5jl5fbzsl6cf6v6o47rrsmywdkazong36wdkbhvtcjq';

const PLYR_LINK = 'https://plyr.fm/track/1567';

/** The DJ's PDS. */
const PDS = 'https://pds.example.com';

const SOUNDCLOUD = 'https://soundcloud.com/neon/tidal-hours';

const ARCHIVE = 'https://archive.org/download/neon-tidal-hours/tidal-hours.mp3';

/** The recording lexicon's `audioBlob` maxSize: 300 MiB. */
const MAX_SIZE = 314_572_800;

/** A `computer.localnetwork.dj.recording` as locallibrary writes it: an hour long, unless `extra` says otherwise. */
const recording = (
	audio: Partial<{ mimeType: string; size: number; cid: string }> = {},
	extra: JsonRecord = { duration: 3600 }
): JsonRecord => ({
	$type: COLLECTION.djRecording,
	audioBlob: {
		$type: 'blob',
		ref: { $link: audio.cid ?? AUDIO_CID },
		mimeType: audio.mimeType ?? 'audio/mpeg',
		size: audio.size ?? 1234
	},
	createdAt: '2026-10-26T12:00:00.000Z',
	...extra
});

type Seeded = { did?: string; collection: string; rkey: string; record: JsonRecord };

/** An `fm.plyr.track` as plyr.fm writes it to the DJ's repo, with its file on plyr's CDN unless `extra` says otherwise. */
const plyrRecord = (extra: JsonRecord = {}): JsonRecord => ({
	$type: 'fm.plyr.track',
	title: 'Tidal Hours',
	artist: 'neon.test',
	fileType: 'mp3',
	audioUrl: 'https://audio.plyr.fm/audio/f1.mp3',
	createdAt: '2026-10-26T12:00:00.000Z',
	...extra
});

type Options = {
	/** The DJ's `fm.plyr.track` at PLYR_URI, as their PDS answers for it (version PLYR_CID); without it, there's none. */
	plyrTrack?: JsonRecord;
	/** plyr.fm's numeric ID for PLYR_URI; without it, plyr.fm doesn't know the track. */
	plyrId?: number | null;
	performs?: (did: string) => boolean;
	now?: () => number;
};

/**
 * A RecordingService over a HappyView that indexed `records` through their record scripts and reads `plyrTrack` from
 * the DJ's PDS, a plyr.fm that knows `plyrId`, and `DJ` as the only account that performs here unless `performs` says
 * otherwise. Counts what it asks.
 */
async function service(records: Seeded[], { plyrTrack, plyrId, performs = (did) => did === DJ, now }: Options = {}) {
	const hv = new FakeHappyView('did:plc:root');

	for (const { did = DJ, ...rest } of records)
		await hv.ingest({ did, cid: (await cidForLex(jsonToLex(rest.record))).toString(), ...rest });
	// What plyr.fm is asked, by path and query.
	const plyr: string[] = [];
	const asked = { happyView: 0, plyr, performers: 0 };

	hv.web = (url) => {
		if (url === `https://plc.directory/${DJ}`)
			return {
				status: 200,
				body: { id: DJ, service: [{ id: '#atproto_pds', type: 'AtprotoPersonalDataServer', serviceEndpoint: PDS }] }
			};

		// ast-grep-ignore: no-direct-pds-read (a URL the fake PDS answers in the emulator; nothing is fetched)
		const isTrack = url.startsWith(`${PDS}/xrpc/com.atproto.repo.getRecord?`) && url.endsWith('&rkey=3plyr');

		return isTrack && plyrTrack ? { status: 200, body: { uri: PLYR_URI, cid: PLYR_CID, value: plyrTrack } } : undefined;
	};

	const directory = new HappyViewClient({
		url: 'http://happyview.test',
		fetch: async (input, init) => {
			asked.happyView++;

			return hv.fetch(new Request(input, init));
		}
	});

	const plyrFetch: typeof globalThis.fetch = async (input) => {
		const url = new URL(input instanceof Request ? input.url : input);
		asked.plyr.push(url.pathname + url.search);

		if (url.pathname !== '/tracks/by-uri' || url.searchParams.get('uri') !== PLYR_URI || plyrId === undefined)
			return new Response('{"error":"NotFound"}', { status: 404 });

		return Response.json({ legacy_id: plyrId, record: { uri: PLYR_URI, cid: PLYR_CID } });
	};

	const recordings = new RecordingService(
		new IndexedRepo(directory, silentLogger),
		new PlyrClient(silentLogger, plyrFetch),
		async (did) => {
			asked.performers++;

			return performs(did);
		},
		silentLogger,
		now
	);

	return { recordings, asked };
}

const set = (record: JsonRecord, rkey = '3set'): Seeded => ({
	collection: COLLECTION.djSet,
	rkey,
	record: { $type: COLLECTION.djSet, date: '2026-09-26', tracks: [], ...record }
});

const ref = (uri: string) => ({ uri, cid: PLYR_CID });

describe('RecordingService.source', () => {
	it("plays a plyr.fm recording from the DJ's record, its file on plyr's CDN, ahead of the set's links", async () => {
		const artwork = 'https://images.plyr.fm/images/abc.jpg';
		const { recordings, asked } = await service([], { plyrTrack: plyrRecord({ imageUrl: artwork }), plyrId: 1567 });

		expect(await recordings.source({ recording: ref(PLYR_URI), links: [{ uri: ARCHIVE }] }, flagsOff)).toEqual({
			kind: 'audio',
			src: 'https://audio.plyr.fm/audio/f1.mp3',
			from: 'plyr.fm',
			artwork,
			link: undefined
		});
		expect(
			await recordings.source({ recording: ref(PLYR_URI), links: [{ uri: SOUNDCLOUD }, { uri: PLYR_LINK }] }, flagsOff)
		).toMatchObject({ kind: 'audio', link: PLYR_LINK });
		expect(asked.plyr).toEqual([]);

		// Artwork only over https, since the page shows it.
		const { recordings: plain } = await service([], {
			plyrTrack: plyrRecord({ imageUrl: 'http://images.plyr.fm/a.jpg' })
		});

		expect(await plain.source({ recording: ref(PLYR_URI) }, flagsOff)).toMatchObject({
			kind: 'audio',
			artwork: undefined
		});
	});

	it("falls back to plyr's own player for a gated, protected or unmirrored track, but takes audio from a link over it", async () => {
		const byUri = `/tracks/by-uri?uri=${encodeURIComponent(PLYR_URI)}`;

		for (const extra of [
			{ supportGate: { type: 'any' } },
			{ audioSpace: 'ats://did:plc:dj/fm.plyr.audio/3plyr' },
			{ audioUrl: undefined },
			{ audioUrl: 'https://pds.example.com/blobs/f1.mp3' },
			{ audioUrl: 'http://audio.plyr.fm/audio/f1.mp3' },
			{ audioUrl: 'not a url' }
		]) {
			const { recordings, asked } = await service([], { plyrTrack: plyrRecord(extra), plyrId: 1567 });

			expect(await recordings.source({ recording: ref(PLYR_URI), links: [{ uri: SOUNDCLOUD }] }, flagsOff)).toEqual({
				kind: 'embed',
				src: 'https://plyr.fm/embed/track/1567',
				platform: 'plyr.fm',
				link: PLYR_LINK
			});
			expect(await recordings.source({ recording: ref(PLYR_URI), links: [{ uri: ARCHIVE }] }, flagsOff)).toMatchObject({
				from: 'archive.org'
			});
			// The ID is remembered for a few minutes.
			expect(asked.plyr).toEqual([byUri]);
		}
	});

	it("uses the links when the DJ's record is gone, changed since, or not a track, or plyr.fm has no ID for it", async () => {
		for (const options of [
			{ plyrId: 1567 },
			{ plyrTrack: plyrRecord({ supportGate: { type: 'any' } }), plyrId: null },
			{ plyrTrack: plyrRecord({ supportGate: { type: 'any' } }) },
			{ plyrTrack: plyrRecord({ audioUrl: 42 }), plyrId: 1567 }
		]) {
			const { recordings } = await service([], options);

			expect(
				await recordings.source({ recording: ref(PLYR_URI), links: [{ uri: SOUNDCLOUD }] }, flagsOff)
			).toMatchObject({
				platform: 'SoundCloud'
			});
		}

		const { recordings } = await service([], { plyrTrack: plyrRecord(), plyrId: 1567 });

		expect(
			await recordings.source(
				{ recording: { uri: PLYR_URI, cid: 'bafyolder' }, links: [{ uri: SOUNDCLOUD }] },
				flagsOff
			)
		).toMatchObject({ platform: 'SoundCloud' });
	});

	it("uses the links when plyr.fm doesn't have the track", async () => {
		const { recordings } = await service([]);

		expect(await recordings.source({ recording: ref(PLYR_URI), links: [{ uri: SOUNDCLOUD }] }, flagsOff)).toMatchObject(
			{
				kind: 'embed',
				platform: 'SoundCloud'
			}
		);
		expect(await recordings.source({ recording: ref(PLYR_URI) }, flagsOff)).toBeNull();
	});

	it("plays a recording on a performer's PDS through the site's audio route", async () => {
		const { recordings } = await service([{ collection: COLLECTION.djRecording, rkey: '3rec', record: recording() }]);

		expect(await recordings.source({ recording: ref(`at://${DJ}/${COLLECTION.djRecording}/3rec`) }, flagsOff)).toEqual({
			kind: 'audio',
			src: `/media/audio/${DJ}/${AUDIO_CID}`,
			from: 'pds'
		});
	});

	it("shows a PDS recording's https cover art, as a plyr.fm track's is shown", async () => {
		const { recordings } = await service([
			{
				collection: COLLECTION.djRecording,
				rkey: '3art',
				record: recording({}, { imageUrl: 'https://img.test/a.jpg' })
			},
			{
				collection: COLLECTION.djRecording,
				rkey: '3http',
				record: recording({}, { imageUrl: 'http://img.test/a.jpg' })
			}
		]);

		const source = (rkey: string) =>
			recordings.source({ recording: ref(`at://${DJ}/${COLLECTION.djRecording}/${rkey}`) }, flagsOff);

		expect(await source('3art')).toMatchObject({ from: 'pds', artwork: 'https://img.test/a.jpg' });
		expect(await source('3http')).toEqual({ kind: 'audio', src: `/media/audio/${DJ}/${AUDIO_CID}`, from: 'pds' });
	});

	it("plays the set's links instead of a PDS recording while pauseRecordingStream is on, and plyr.fm's as before", async () => {
		const { recordings } = await service([{ collection: COLLECTION.djRecording, rkey: '3rec', record: recording() }], {
			plyrTrack: plyrRecord()
		});

		const paused = { ...flagsOff, pauseRecordingStream: true };
		const pds = ref(`at://${DJ}/${COLLECTION.djRecording}/3rec`);

		expect(await recordings.source({ recording: pds, links: [{ uri: SOUNDCLOUD }] }, paused)).toMatchObject({
			kind: 'embed',
			platform: 'SoundCloud'
		});
		expect(await recordings.source({ recording: pds }, paused)).toBeNull();
		expect(await recordings.source({ recording: ref(PLYR_URI) }, paused)).toMatchObject({ from: 'plyr.fm' });
	});

	it('plays a recording without duration, which the player reads from the audio', async () => {
		const { recordings } = await service([
			{ collection: COLLECTION.djRecording, rkey: '3rec', record: recording({}, {}) }
		]);

		expect(
			await recordings.source({ recording: ref(`at://${DJ}/${COLLECTION.djRecording}/3rec`) }, flagsOff)
		).toMatchObject({
			src: `/media/audio/${DJ}/${AUDIO_CID}`
		});
		expect(await recordings.audio(DJ, AUDIO_CID)).toEqual({ mimeType: 'audio/mpeg', size: 1234 });
	});

	it('plays a video/mp4 recording, the type a PDS gives an M4A it reads as video', async () => {
		const { recordings } = await service([
			{ collection: COLLECTION.djRecording, rkey: '3rec', record: recording({ mimeType: 'video/mp4' }) }
		]);

		expect(
			await recordings.source({ recording: ref(`at://${DJ}/${COLLECTION.djRecording}/3rec`) }, flagsOff)
		).toMatchObject({
			src: `/media/audio/${DJ}/${AUDIO_CID}`
		});
		expect(await recordings.audio(DJ, AUDIO_CID)).toEqual({ mimeType: 'video/mp4', size: 1234 });
	});

	it("takes a recording of the lexicon's maxSize, and not a byte more", async () => {
		const { recordings } = await service([
			{ collection: COLLECTION.djRecording, rkey: 'cap', record: recording({ cid: 'bafycap', size: MAX_SIZE }) },
			{ collection: COLLECTION.djRecording, rkey: 'over', record: recording({ cid: 'bafyover', size: MAX_SIZE + 1 }) }
		]);

		expect(
			await recordings.source({ recording: ref(`at://${DJ}/${COLLECTION.djRecording}/cap`) }, flagsOff)
		).toMatchObject({
			src: `/media/audio/${DJ}/bafycap`
		});
		expect(await recordings.audio(DJ, 'bafycap')).toEqual({ mimeType: 'audio/mpeg', size: MAX_SIZE });
		expect(
			await recordings.source({ recording: ref(`at://${DJ}/${COLLECTION.djRecording}/over`) }, flagsOff)
		).toBeNull();
		expect(await recordings.audio(DJ, 'bafyover')).toBeNull();
	});

	it("doesn't offer a PDS recording that isn't audio, is too big, is missing, or isn't a performer's", async () => {
		const { recordings } = await service([
			{ collection: COLLECTION.djRecording, rkey: 'video', record: recording({ mimeType: 'video/webm' }) },
			{ collection: COLLECTION.djRecording, rkey: 'huge', record: recording({ size: MAX_SIZE + 1 }) },
			{ did: STRANGER, collection: COLLECTION.djRecording, rkey: '3rec', record: recording() }
		]);

		for (const uri of [
			`at://${DJ}/${COLLECTION.djRecording}/video`,
			`at://${DJ}/${COLLECTION.djRecording}/huge`,
			`at://${DJ}/${COLLECTION.djRecording}/gone`,
			`at://${STRANGER}/${COLLECTION.djRecording}/3rec`,
			`at://${DJ}/app.bsky.feed.post/3rec`
		])
			expect(await recordings.source({ recording: ref(uri) }, flagsOff)).toBeNull();
	});
});

describe('RecordingService.set and forMix', () => {
	it('reads a set through HappyView, and nothing for one it lacks', async () => {
		const { recordings } = await service([set({ title: 'Tidal Hours', links: [{ uri: SOUNDCLOUD }] })]);

		expect(await recordings.set(DJ, '3set')).toMatchObject({
			uri: `at://${DJ}/${COLLECTION.djSet}/3set`,
			title: 'Tidal Hours'
		});
		expect(await recordings.set(DJ, 'gone')).toBeNull();
		expect(await recordings.set('not a did', '3set')).toBeNull();
		expect(await recordings.set(DJ, '3set/../x')).toBeNull();
	});

	it("reads a set HappyView keeps as written but the site can't parse as none", async () => {
		// The set script keeps tracks as written, and a track's key isn't a Camelot key.
		const { recordings } = await service([set({ tracks: [{ title: 'Night Bus', key: 'not a key' }] }, '3odd')]);

		expect(await recordings.set(DJ, '3odd')).toBeNull();
	});

	it("plays a mix's own link when the directory answers with something that isn't JSON", async () => {
		const garbled = new HappyViewClient({ url: 'http://happyview.test', fetch: async () => new Response('<html>') });

		const recordings = new RecordingService(
			new IndexedRepo(garbled, silentLogger),
			new PlyrClient(silentLogger, async () => new Response('{}', { status: 404 })),
			async () => true,
			silentLogger
		);

		expect(
			await recordings.forMix(
				{ url: SOUNDCLOUD, set: { uri: `at://${DJ}/${COLLECTION.djSet}/3set`, cid: 'bafyx' } },
				flagsOff
			)
		).toMatchObject({ platform: 'SoundCloud' });
	});

	it("plays a mix's linked set, taking audio from either the set or the mix's own link", async () => {
		const { recordings } = await service(
			[set({ recording: ref(PLYR_URI) }), set({ links: [{ uri: SOUNDCLOUD }] }, '3embed')],
			{ plyrTrack: plyrRecord() }
		);

		const setUri = (rkey: string) => ({ uri: `at://${DJ}/${COLLECTION.djSet}/${rkey}`, cid: 'bafyx' });

		expect(await recordings.forMix({ url: SOUNDCLOUD, set: setUri('3set') }, flagsOff)).toMatchObject({
			from: 'plyr.fm'
		});
		expect(await recordings.forMix({ url: ARCHIVE, set: setUri('3embed') }, flagsOff)).toMatchObject({
			from: 'archive.org'
		});
		expect(
			await recordings.forMix({ url: 'https://www.mixcloud.com/neon/x/', set: setUri('3embed') }, flagsOff)
		).toMatchObject({
			platform: 'SoundCloud'
		});
		expect(await recordings.forMix({ url: SOUNDCLOUD, set: setUri('gone') }, flagsOff)).toMatchObject({
			platform: 'SoundCloud'
		});
		expect(await recordings.forMix({ url: 'https://neon.example/mix' }, flagsOff)).toBeNull();
	});

	it("plays a mix's own recording before its linked set, and its link when the recording can't play", async () => {
		const { recordings } = await service([set({ links: [{ uri: SOUNDCLOUD }] })], { plyrTrack: plyrRecord() });
		const linked = { uri: `at://${DJ}/${COLLECTION.djSet}/3set`, cid: 'bafyx' };

		expect(await recordings.forMix({ url: SOUNDCLOUD, set: linked, recording: ref(PLYR_URI) }, flagsOff)).toMatchObject(
			{
				from: 'plyr.fm',
				src: 'https://audio.plyr.fm/audio/f1.mp3'
			}
		);
		// A plyr.fm mix's link is its track's page, for when the file won't play.
		expect(await recordings.forMix({ url: PLYR_LINK, recording: ref(PLYR_URI) }, flagsOff)).toMatchObject({
			from: 'plyr.fm',
			link: PLYR_LINK
		});
		expect(
			await recordings.forMix({ url: SOUNDCLOUD, recording: ref(`at://${DJ}/app.bsky.feed.post/3rec`) }, flagsOff)
		).toMatchObject({ platform: 'SoundCloud' });

		const { recordings: offline } = await service([]);

		expect(await offline.forMix({ url: SOUNDCLOUD, recording: ref(PLYR_URI) }, flagsOff)).toMatchObject({
			platform: 'SoundCloud'
		});
	});

	it("plays a mix's link instead of its own or its set's PDS recording while pauseRecordingStream is on", async () => {
		const pds = ref(`at://${DJ}/${COLLECTION.djRecording}/3rec`);

		const { recordings } = await service([
			{ collection: COLLECTION.djRecording, rkey: '3rec', record: recording() },
			set({ recording: pds })
		]);

		const paused = { ...flagsOff, pauseRecordingStream: true };
		const linked = { uri: `at://${DJ}/${COLLECTION.djSet}/3set`, cid: 'bafyx' };

		expect(await recordings.forMix({ url: SOUNDCLOUD, recording: pds }, paused)).toMatchObject({
			platform: 'SoundCloud'
		});
		expect(await recordings.forMix({ url: SOUNDCLOUD, set: linked }, paused)).toMatchObject({ platform: 'SoundCloud' });
	});
});

describe('RecordingService.audio', () => {
	it('finds the declared type and size of the recording whose blob it is', async () => {
		const { recordings } = await service([
			{ collection: COLLECTION.djRecording, rkey: 'a', record: recording({ cid: 'bafyother' }) },
			{ collection: COLLECTION.djRecording, rkey: 'b', record: recording({ mimeType: 'audio/ogg', size: 999 }) }
		]);

		expect(await recordings.audio(DJ, AUDIO_CID)).toEqual({ mimeType: 'audio/ogg', size: 999 });
		expect(await recordings.audio(DJ, 'bafyunreferenced')).toBeNull();
	});

	it("refuses a blob a non-performer's recording, a video or an oversize one references", async () => {
		const { recordings } = await service([
			{ did: STRANGER, collection: COLLECTION.djRecording, rkey: 'a', record: recording() },
			{
				collection: COLLECTION.djRecording,
				rkey: 'v',
				record: recording({ cid: 'bafyvideo', mimeType: 'video/webm' })
			},
			{ collection: COLLECTION.djRecording, rkey: 'h', record: recording({ cid: 'bafyhuge', size: MAX_SIZE + 1 }) }
		]);

		expect(await recordings.audio(STRANGER, AUDIO_CID)).toBeNull();
		expect(await recordings.audio(DJ, 'bafyvideo')).toBeNull();
		expect(await recordings.audio(DJ, 'bafyhuge')).toBeNull();
	});

	it('reuses a lookup for a minute, since every seek asks again', async () => {
		let now = 0;

		const { recordings, asked } = await service(
			[{ collection: COLLECTION.djRecording, rkey: 'a', record: recording() }],
			{ now: () => now }
		);

		await recordings.audio(DJ, AUDIO_CID);
		const lookups = asked.happyView;
		await recordings.audio(DJ, AUDIO_CID);
		expect(asked).toMatchObject({ happyView: lookups, performers: 1 });

		now += 60_000;
		expect(await recordings.audio(DJ, AUDIO_CID)).toEqual({ mimeType: 'audio/mpeg', size: 1234 });
		expect(asked.happyView).toBeGreaterThan(lookups);
		expect(asked.performers).toBe(2);
	});

	it('forgets the oldest lookups once it holds 500', async () => {
		const { recordings, asked } = await service([], { performs: () => false });
		const accounts = Array.from({ length: 501 }, (_, index) => `did:plc:dj${index}`);

		for (const did of accounts) await recordings.audio(did, AUDIO_CID);
		expect(asked.performers).toBe(501);

		await recordings.audio(accounts[1], AUDIO_CID);
		expect(asked.performers).toBe(501);
		await recordings.audio(accounts[0], AUDIO_CID);
		expect(asked.performers).toBe(502);
	});

	it("reads a performer check that fails as no, and doesn't remember it", async () => {
		let fail = true;

		const { recordings } = await service([{ collection: COLLECTION.djRecording, rkey: 'a', record: recording() }], {
			performs: () => {
				if (fail) throw new Error('directory down');

				return true;
			}
		});

		expect(await recordings.source({ recording: ref(`at://${DJ}/${COLLECTION.djRecording}/a`) }, flagsOff)).toBeNull();
		fail = false;
		expect(
			await recordings.source({ recording: ref(`at://${DJ}/${COLLECTION.djRecording}/a`) }, flagsOff)
		).toMatchObject({
			from: 'pds'
		});
	});
});
