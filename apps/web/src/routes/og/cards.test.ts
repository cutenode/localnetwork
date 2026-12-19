import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type HttpError, isHttpError, isRedirect, type Redirect } from '@sveltejs/kit';
import { imageSize } from 'image-size';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { MixReport } from '#lib/mix/report.ts';
import { sampleReport } from '#lib/mix/sample.ts';
import { asShowDate, nightLabel } from '#lib/format.ts';
import ArtistCard from '#lib/og/cards/ArtistCard.svelte';
import PerformerCard from '#lib/og/cards/PerformerCard.svelte';
import SetCard from '#lib/og/cards/SetCard.svelte';
import { COLLECTION } from '#lib/nsid.ts';
import { CARD, SERVED } from '#lib/og/style.ts';
import { silentLogger } from '#lib/server/logger.ts';
import type { JsonRecord } from '#lib/server/atproto/repo-client.ts';
import { HappyViewError } from '#lib/server/happyview/client.ts';
import { pageMeta, profileMeta, unclaimedDjMeta, withLoop } from '#lib/server/meta.ts';
import { performerCard } from '#lib/server/og/cards.ts';
import { createClipStore } from '#lib/server/og/clips.ts';
import { loopOf } from '#lib/server/og/loops.ts';
import { MAX_CARD_BYTES, renderCard } from '#lib/server/og/render.ts';
import { cardPaths } from '#lib/server/og/paths.ts';
import { cards } from '#lib/server/og/serve.ts';
import { PlyrClient } from '#lib/server/plyr.ts';
import { RecordingService } from '#lib/server/services/recordings.ts';
import type { ShowInput, ShowService } from '#lib/server/services/shows.ts';
import type { SupportService } from '#lib/server/services/supports.ts';
import type { TracklistService } from '#lib/server/services/tracklists.ts';
import { ROOT } from '#lib/server/testing/core.ts';
import { BERLIN } from '#lib/server/testing/performers.ts';
import { ADMIN, DJ, pressKitServices } from '#lib/server/testing/press-kits.ts';
import { djShown } from '#lib/server/shown-performer.ts';
import { flagsOff } from '#lib/testing/flags.ts';
import { callRoute } from '#lib/testing/route-event.ts';
import type { Flags, Mix, ProfileView, TrackPlays } from '#lib/types.ts';
import { GET as artistCard } from './artist/[mbid].png/+server.ts';
import { GET as djCard } from './dj/[did]/[cid].png/+server.ts';
import { GET as djLoop } from './dj/[did]/loops/[version].mp4/+server.ts';
import { GET as djMixCard } from './dj/[did]/mixes/[n]/[cid].png/+server.ts';
import { GET as djSetCard } from './dj/[did]/sets/[rkey]/[version].png/+server.ts';
import { GET as pressKitCard } from './press-kit/[rkey]/[cid].png/+server.ts';
import { GET as siteCard } from './site.png/+server.ts';
import { GET as loop } from './loops/[version].mp4/+server.ts';
import { GET as unclaimedDjCard } from './unclaimed-dj/[rkey]/[cid].png/+server.ts';

/** What a route answers: a response, or the HTTP error or redirect it throws. */
type Outcome = Response | HttpError | Redirect;

const MBID = '2a8e4f60-1c3b-4d7e-9a05-6b1f0c2d3e41';

/** Someone with no profile here. */
const NO_PROFILE = 'did:plc:noprofile';

/**
 * A plain photo. Noise, the hardest picture to keep a card's PNG small with, is render.test.ts's; here it only made each
 * card a slow palette re-encode, which coverage on CI took past the test's time limit.
 */
const photo = (width: number, height: number) =>
	sharp({ create: { width, height, channels: 3, background: '#5a5a70' } })
		.jpeg()
		.toBuffer();

const json = (report: MixReport) => ({
	bytes: new TextEncoder().encode(JSON.stringify(report)),
	mimeType: 'application/json'
});

/** Two mixes with a tracklist (the second's with a cover of its own, so its card shows that), and one without. */
const MIXES: Mix[] = [
	{ title: 'Late Room', url: 'https://mixes.test/late-room' },
	{ title: 'Warehouse', url: 'https://mixes.test/warehouse' },
	{ title: 'No tracklist', url: 'https://mixes.test/plain' }
];

/** The site's address, which page metadata names its cards and loops under. */
const SITE = 'https://localnetwork.test';

const IMMUTABLE = 'public, max-age=31536000, immutable';

const HOURLY = 'public, max-age=3600';

describe('link-preview cards', () => {
	let f: Awaited<ReturnType<typeof pressKitServices>>;
	let t: Awaited<ReturnType<typeof pressKitServices>>['t'];
	let profile: ProfileView;
	let dir: string;
	let clips: ReturnType<typeof createClipStore>;

	beforeEach(async () => {
		f = await pressKitServices();
		t = f.t;
		dir = await mkdtemp(join(tmpdir(), 'og-loops-'));
		// ffmpeg's stand-in, which CI's runners don't have: it writes the list of frames it was given as the clip.
		await writeFile(join(dir, 'ffmpeg'), '#!/bin/sh\nfor last; do :; done\ncp frames.txt "$last"\n');
		await chmod(join(dir, 'ffmpeg'), 0o755);
		clips = createClipStore({
			dir: join(dir, 'clips'),
			budget: 1_000_000,
			logger: silentLogger,
			ffmpeg: join(dir, 'ffmpeg')
		});
		const cover = `data:image/jpeg;base64,${(await photo(200, 200)).toString('base64')}`;
		const tracklists = [json(sampleReport), json({ ...sampleReport, mix: { ...sampleReport.mix, cover } })];

		// DJ's profile, with their picture and their mixes' tracklists, which their own repo holds.
		await t.profiles.save(await t.viewer(DJ), {
			basics: { name: 'Neon Tide', location: BERLIN },
			performer: { genres: ['techno', 'electro'], mixes: MIXES },
			takesInquiries: true,
			avatar: { upload: { bytes: await photo(400, 400), mimeType: 'image/jpeg' } },
			tracklists,
			swap: (await t.profiles.get(DJ))!.cid
		});
		profile = (await t.profiles.get(DJ))!;
	});
	afterEach(async () => {
		await clips.idle();
		await t.audit.idle();
		await t.db.destroy();
		await rm(dir, { recursive: true, force: true });
	});

	/** Sets, read through the directory. */
	const recordings = () =>
		new RecordingService(
			t.indexedRepo,
			new PlyrClient(silentLogger, async () => new Response('{}', { status: 404 })),
			async () => true,
			silentLogger
		);

	/**
	 * What `handler` answers an anonymous GET with, as a crawler asks, with any of the app's services replaced. It makes
	 * no loops unless `flags` turn pauseOgClips off.
	 */
	const get = async (
		handler: (event: never) => Response | Promise<Response>,
		params: Record<string, string>,
		services: {
			supports?: Pick<SupportService, 'artist'>;
			tracklists?: Pick<TracklistService, 'published'>;
			shows?: Pick<ShowService, 'forPerformer'>;
		} = {},
		flags: Partial<Flags> = {}
	): Promise<Outcome> => {
		const locals = {
			app: { ...t, rootDid: ROOT, recordings: recordings(), clips, ...services },
			viewer: null,
			log: silentLogger,
			flags: { ...flagsOff, pauseOgClips: true, ...flags }
		};

		try {
			// SAFETY: these routes read only params and locals, and the services are the app's own.
			return await handler({ params, locals } as never);
		} catch (cause) {
			if (isHttpError(cause) || isRedirect(cause)) return cause;
			throw cause;
		}
	};

	/**
	 * The card a route answered with, checked to be a PNG at its served size (or half that, when too heavy) small enough
	 * for every app's preview.
	 */
	const card = async (outcome: Outcome) => {
		if (!(outcome instanceof Response)) throw new Error(`expected a card, got ${outcome.status}`);
		const png = new Uint8Array(await outcome.arrayBuffer());
		const { type, width, height } = imageSize(png);

		expect(outcome.headers.get('content-type')).toBe('image/png');
		expect(type).toBe('png');
		expect([SERVED, CARD]).toContainEqual({ width, height });
		expect(png.byteLength).toBeLessThanOrEqual(MAX_CARD_BYTES);

		return outcome.headers.get('cache-control');
	};

	/** DJ's profile with a `tagline` no other test gives it, so no card at its CID is kept from another test. */
	const retagged = async (tagline: string) => {
		await t.profiles.save(await t.viewer(DJ), {
			basics: profile.record.basics,
			performer: { ...profile.record.performer, tagline },
			takesInquiries: true,
			avatar: 'keep',
			swap: (await t.profiles.get(DJ))!.cid
		});

		return (await t.profiles.get(DJ))!;
	};

	it("is a 404 for a DJ, their mix, their set or their press kit once their account isn't active, and a 410 once it's deleted", async () => {
		const kit = await f.publish(DJ);

		const answers = async () =>
			[
				await get(djCard, { did: DJ, cid: profile.cid }),
				await get(djMixCard, { did: DJ, n: '1', cid: profile.cid }),
				await get(djSetCard, { did: DJ, rkey: '3kset1', version: 'any' }),
				await get(pressKitCard, { rkey: kit.rkey, cid: kit.cid })
			].map((outcome) => outcome.status);

		await f.managersAre('deactivated', 'active');
		expect(await answers()).toEqual([404, 404, 404, 404]);

		await f.managersAre('deleted', 'active');
		expect(await answers()).toEqual([410, 410, 410, 410]);
	});

	describe("a DJ's", () => {
		const params = (cid: string) => ({ did: DJ, cid });

		it('is kept an hour at the CID of their profile, and sends an old CID to the current card', async () => {
			expect(await card(await get(djCard, params(profile.cid)))).toBe(HOURLY);
			expect(await get(djCard, params('bafyold'))).toMatchObject({
				status: 302,
				location: `/og/dj/${DJ}/${profile.cid}.png`
			});
		});

		it.each([
			['not a picture', 'not a picture'],
			// sharp would read an SVG, whatever type it was stored as.
			['an SVG stored as a PNG', '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>']
		])('shows the monogram when the avatar is %s', async (_name, text) => {
			await t.profiles.save(await t.viewer(DJ), {
				basics: { name: 'Neon Tide', location: BERLIN },
				performer: profile.record.performer,
				avatar: { upload: { bytes: new TextEncoder().encode(text), mimeType: 'image/png' } },
				swap: profile.cid
			});

			expect(await card(await get(djCard, params((await t.profiles.get(DJ))!.cid)))).toBe(HOURLY);
		});

		/** A show of DJ's on `date` next year, at Halle Nord. */
		const announce = async (date: string, fields: Partial<ShowInput> = {}) =>
			t.shows.save(await t.viewer(DJ), f.team.uri, {
				name: 'Tidal Hours',
				date: `${new Date().getUTCFullYear() + 1}-${date}`,
				start: '23:00',
				end: '06:00',
				venue: 'Halle Nord',
				location: { city: 'Berlin', country: 'DE', latE6: 52_520_000, lngE6: 13_405_000 },
				tickets: '',
				cancelled: false,
				...fields
			});

		it("draws their next gig that isn't cancelled, and the waveform of the first mix with a tracklist", async () => {
			const waveform = { ...sampleReport.waveform, low: sampleReport.waveform.low.map((value) => 255 - value) };

			await t.profiles.save(await t.viewer(DJ), {
				basics: { name: 'Neon Tide', location: BERLIN },
				performer: { genres: ['techno'], mixes: MIXES, tagline: 'Next gig' },
				avatar: 'remove',
				tracklists: [undefined, json({ ...sampleReport, waveform })],
				swap: profile.cid
			});
			await announce('11-07', { name: 'Called off', cancelled: true });
			const [next] = await Promise.all([announce('11-14'), announce('12-05', { name: 'Later' })]);
			const current = (await t.profiles.get(DJ))!;
			const startsAt = (await t.shows.forPerformer(f.team.uri)).find((show) => show.uri === next.uri)!.event.startsAt;

			const answer = await get(djCard, params(current.cid));

			const expected = await renderCard(PerformerCard, {
				...performerCard(djShown(current), null),
				nextGig: { night: nightLabel(asShowDate(startsAt)), place: 'Tidal Hours · Halle Nord, Berlin' },
				waveform
			});

			if (!(answer instanceof Response)) throw new Error(`expected a card, got ${answer.status}`);
			expect(new Uint8Array(await answer.arrayBuffer())).toEqual(expected);
		});

		it("is drawn without their next gig when the directory doesn't answer, and kept only ten minutes", async () => {
			const current = await retagged('Directory down');

			const shows = {
				forPerformer: async () => {
					throw new HappyViewError(503, 'offline');
				}
			};

			expect(await card(await get(djCard, params(current.cid), { shows }))).toBe('public, max-age=600');
		});

		it("is drawn without their picture when it doesn't load, and kept only ten minutes", async () => {
			// A tagline no other test gives them, so no card at this CID is kept from another test.
			await t.profiles.save(await t.viewer(DJ), {
				basics: profile.record.basics,
				performer: { ...profile.record.performer, tagline: 'Picture missing' },
				avatar: 'keep',
				swap: profile.cid
			});
			const current = (await t.profiles.get(DJ))!;
			t.net.blobs.delete(current.record.basics.avatar?.ref.$link ?? '');

			expect(await card(await get(djCard, params(current.cid)))).toBe('public, max-age=600');
		});

		it('is a 404 for a profile without the performer section, or none', async () => {
			await t.profiles.save(await t.viewer(DJ), { basics: { name: 'Neon Tide' }, avatar: 'keep', swap: profile.cid });

			expect(await get(djCard, params((await t.profiles.get(DJ))!.cid))).toMatchObject({ status: 404 });
			expect(await get(djCard, { did: 'did:plc:nobody', cid: profile.cid })).toMatchObject({ status: 404 });
		});
	});

	describe("a mix's", () => {
		it("is drawn from its tracklist, in the DJ's repo, and cached for good at the record's CID", async () => {
			expect(await card(await get(djMixCard, { did: DJ, n: '1', cid: profile.cid }))).toBe(IMMUTABLE);
			expect(await card(await get(djMixCard, { did: DJ, n: '2', cid: profile.cid }))).toBe(IMMUTABLE);
			expect(await get(djMixCard, { did: DJ, n: '1', cid: 'bafyold' })).toMatchObject({
				status: 302,
				location: `/og/dj/${DJ}/mixes/1/${profile.cid}.png`
			});
		});

		it("is a 404 for a mix that isn't there or has no tracklist", async () => {
			for (const n of ['3', '4', '0', 'x']) {
				expect(await get(djMixCard, { did: DJ, n, cid: profile.cid })).toMatchObject({ status: 404 });
			}

			expect(await get(djMixCard, { did: 'did:plc:nobody', n: '1', cid: profile.cid })).toMatchObject({ status: 404 });
		});

		it("answers with the tracklist's own error when it can't be fetched, and lets anything else through", async () => {
			const params = { did: DJ, n: '1', cid: profile.cid };
			const failing = new Error('out of memory');

			const tracklists = {
				published: async () => {
					throw failing;
				}
			};

			t.net.blobs.delete(profile.record.performer?.mixes?.[0]?.tracklist?.ref.$link ?? '');

			expect(await get(djMixCard, params)).toMatchObject({
				status: 502,
				body: { message: 'This tracklist could not be fetched right now.' }
			});
			await expect(get(djMixCard, params, { tracklists })).rejects.toBe(failing);
		});
	});

	describe("a press kit's", () => {
		it('shows its first public photo, cached for good at the press kit CID', async () => {
			const image = await t.net.client(DJ).uploadBlob(await photo(2400, 1600), 'image/jpeg');
			const kit = await f.publish(DJ, { photos: [{ image, alt: 'Neon Tide behind the decks' }] });
			const params = (cid: string) => ({ rkey: kit.rkey, cid });

			const answer = await get(pressKitCard, params(kit.cid));

			if (!(answer instanceof Response)) throw new Error(`expected a card, got ${answer.status}`);
			// Its top-left pixel is the photo's gray (#5a5a70) under the lightest of its shade, not the card's near-black.
			const corner = sharp(await answer.clone().arrayBuffer()).extract({ left: 0, top: 0, width: 1, height: 1 });
			const [red] = await corner.raw().toBuffer();

			expect(await card(answer)).toBe(IMMUTABLE);
			expect(red).toBeGreaterThan(64);
			expect(await get(pressKitCard, params(profile.cid))).toMatchObject({
				status: 302,
				location: `/og/press-kit/${kit.rkey}/${kit.cid}.png`
			});
		});

		it("is the performer card without a photo or a headline, and a 404 for a kit that isn't there", async () => {
			const kit = await f.publish(DJ, { headline: undefined });

			expect(kit.record.headline).toBeUndefined();
			expect(await card(await get(pressKitCard, { rkey: kit.rkey, cid: kit.cid }))).toBe(IMMUTABLE);
			expect(await get(pressKitCard, { rkey: '3kxxxxxxxxx22', cid: kit.cid })).toMatchObject({ status: 404 });
		});

		it('is a 404 for a press kit of a DJ with no profile to draw', async () => {
			const kit = await f.publish(DJ);
			const { value } = t.net.records.get(`${ROOT}|${COLLECTION.epk}|${kit.rkey}`)!;
			const rkey = '3kxxxxxxxxx33';

			const stray = await t.net.client(ROOT).putRecord({
				collection: COLLECTION.epk,
				rkey,
				record: { ...value, performer: (await t.teams.forDj(NO_PROFILE)).uri }
			});

			t.epks.forget();
			expect(await get(pressKitCard, { rkey, cid: stray.cid })).toMatchObject({ status: 404 });
		});
	});

	/** A set `did` played at Halle Nord, with `tracks`, in their own repo. */
	const putSet = (did: string, rkey: string, tracks: JsonRecord[], title?: string) =>
		t.net.client(did).putRecord({
			collection: COLLECTION.djSet,
			rkey,
			record: {
				$type: COLLECTION.djSet,
				...(title && { title }),
				date: '2026-09-12',
				kind: 'club',
				venue: 'Halle Nord',
				location: {
					$type: 'community.lexicon.location.address',
					name: 'Halle Nord',
					locality: 'Berlin',
					country: 'DE'
				},
				tracks,
				createdAt: '2026-10-01T00:00:00Z'
			}
		});

	describe("a set's", () => {
		const tracks = [
			{ trackName: 'Night Bus', artists: [{ artistName: 'Ferrule' }, { artistName: 'Kiln' }] },
			{ trackName: 'Kept back', unidentified: true },
			{ startSeconds: 600 },
			{ trackName: 'Dawn Chorus', artist: 'Mira Okonkwo' },
			{ trackName: 'Signal Path' },
			{ trackName: 'Tidal Hours', artist: 'Ferrule' }
		];

		/** Where the card of `did`'s set `rkey` is, from where an old version sends. */
		const current = async (did: string, rkey: string) => {
			const sent = await get(djSetCard, { did, rkey, version: 'old' });

			if (!isRedirect(sent)) throw new Error(`expected a redirect, got ${sent.status}`);

			return sent.location;
		};

		const versionOf = (location: string) => location.split('/').at(-1)!.replace('.png', '');

		it('draws who played it, its name, night and place, and its first three named tracks, cached for good at a hash of them', async () => {
			await t.profiles.save(await t.viewer(DJ), {
				basics: { name: 'Neon Tide' },
				performer: profile.record.performer,
				avatar: 'remove',
				swap: profile.cid
			});
			await putSet(DJ, '3kset2', tracks, 'Closing');
			const location = await current(DJ, '3kset2');

			expect(location).toMatch(new RegExp(`^/og/dj/${DJ}/sets/3kset2/[0-9a-f]{24}\\.png$`));
			const answer = await get(djSetCard, { did: DJ, rkey: '3kset2', version: versionOf(location) });

			const expected = await renderCard(SetCard, {
				title: 'Closing',
				dj: 'Neon Tide',
				avatar: null,
				// Node 24 writes September as "Sept" in en-GB, which nights are written in.
				night: nightLabel('2026-09-12', true),
				place: 'Halle Nord, Berlin',
				count: 6,
				tracks: [
					{ n: 1, title: 'Night Bus', artist: 'Ferrule, Kiln' },
					{ n: 4, title: 'Dawn Chorus', artist: 'Mira Okonkwo' },
					{ n: 5, title: 'Signal Path', artist: '' }
				]
			});

			if (!(answer instanceof Response)) throw new Error(`expected a card, got ${answer.status}`);
			expect(answer.headers.get('cache-control')).toBe(IMMUTABLE);
			expect(new Uint8Array(await answer.arrayBuffer())).toEqual(expected);
		});

		it("draws the DJ's picture, and moves to a new version when it changes", async () => {
			await putSet(DJ, '3kset3', tracks);
			const before = await current(DJ, '3kset3');

			expect(await card(await get(djSetCard, { did: DJ, rkey: '3kset3', version: versionOf(before) }))).toBe(IMMUTABLE);
			await t.profiles.save(await t.viewer(DJ), {
				basics: profile.record.basics,
				performer: profile.record.performer,
				avatar: { upload: { bytes: await photo(300, 300), mimeType: 'image/jpeg' } },
				swap: profile.cid
			});

			expect(await current(DJ, '3kset3')).not.toBe(before);
		});

		it('names a DJ with no profile by their handle, and is a 404 for a set that is not there', async () => {
			await putSet(NO_PROFILE, '3kset4', tracks.slice(0, 1));

			const location = await current(NO_PROFILE, '3kset4');

			expect(await card(await get(djSetCard, { did: NO_PROFILE, rkey: '3kset4', version: versionOf(location) }))).toBe(
				IMMUTABLE
			);
			expect(await get(djSetCard, { did: DJ, rkey: '3kmissing', version: 'old' })).toMatchObject({ status: 404 });
		});
	});

	describe("an unclaimed DJ's", () => {
		const on = { spacePages: true };

		/** Ada, whom a lineup of a party ADMIN hosts names, with `links`. */
		const ada = async (links: string[]) => {
			const admin = await t.viewer(ADMIN);
			const party = await t.parties.start(admin, { basics: { name: 'Night Shift' }, avatar: 'keep', publish: true });

			return (await t.unclaimedDjs.add(admin, party, { name: 'DJ Ada', links })).dj;
		};

		it('draws their name and where to find them, each place once, cached for good at their record CID', async () => {
			const dj = await ada(['soundcloud.com/ada', 'soundcloud.com/ada-live', 'instagram.com/ada']);
			const answer = await get(unclaimedDjCard, { rkey: dj.rkey, cid: dj.cid }, {}, on);

			const expected = await renderCard(PerformerCard, {
				name: 'DJ Ada',
				kind: 'DJ · Not on Local Network yet',
				city: '',
				tags: ['SoundCloud', 'Instagram'],
				avatar: null
			});

			if (!(answer instanceof Response)) throw new Error(`expected a card, got ${answer.status}`);
			expect(answer.headers.get('cache-control')).toBe(IMMUTABLE);
			expect(new Uint8Array(await answer.arrayBuffer())).toEqual(expected);
			expect(await get(unclaimedDjCard, { rkey: dj.rkey, cid: 'bafyold' }, {}, on)).toMatchObject({
				status: 302,
				location: `/og/unclaimed-dj/${dj.rkey}/${dj.cid}.png`
			});
		});

		it("is a 404 once they claim it, for one that isn't there, and while spacePages is off", async () => {
			const dj = await ada([]);

			expect(await get(unclaimedDjCard, { rkey: dj.rkey, cid: dj.cid })).toMatchObject({ status: 404 });
			expect(await get(unclaimedDjCard, { rkey: '3kxxxxxxxxx44', cid: dj.cid }, {}, on)).toMatchObject({ status: 404 });
			await t.unclaimedDjs.markClaimed(dj.rkey, DJ);
			expect(await get(unclaimedDjCard, { rkey: dj.rkey, cid: dj.cid }, {}, on)).toMatchObject({ status: 404 });
		});
	});

	describe("an artist's", () => {
		/** A set that credits the artist `mbid`. */
		const credit = (mbid: string) =>
			putSet(DJ, '3kset1', [
				{ trackName: 'Night Bus', artist: 'Ferrule', artists: [{ artistName: 'Ferrule', artistMbId: `mbid:${mbid}` }] }
			]);

		const offline = {
			supports: {
				artist: async () => {
					throw new HappyViewError(503, 'offline');
				}
			}
		};

		it('counts the DJs who played them, kept for an hour, and served from memory without the directory', async () => {
			await credit(MBID);

			expect(await card(await get(artistCard, { mbid: MBID }))).toBe('public, max-age=3600');
			expect(await card(await get(artistCard, { mbid: MBID }, offline))).toBe('public, max-age=3600');
		});

		it('draws their three most supported tracks, most supported first, whatever order the directory gives', async () => {
			const mbid = '7d1c2b3a-4e5f-4a6b-8c7d-9e0f1a2b3c4d';

			const track = (title: string, supports: number): TrackPlays => ({
				track: { key: `name:${title}`, title, artists: [{ name: 'Ferrule', mbid }], supports },
				plays: []
			});

			const supports = {
				artist: async () => ({
					artist: { name: 'Ferrule', mbid, supports: 10, djCount: 4 },
					tracks: [track('Night Bus', 1), track('Dawn Chorus', 4), track('Tidal Hours', 2), track('Kiln', 3)],
					djs: {}
				})
			};

			const answer = await get(artistCard, { mbid }, { supports });

			const expected = await renderCard(ArtistCard, {
				name: 'Ferrule',
				djCount: 4,
				tracks: [
					{ title: 'Dawn Chorus', supports: 4 },
					{ title: 'Kiln', supports: 3 },
					{ title: 'Tidal Hours', supports: 2 }
				]
			});

			if (!(answer instanceof Response)) throw new Error(`expected a card, got ${answer.status}`);

			expect(new Uint8Array(await answer.arrayBuffer())).toEqual(expected);
		});

		it('asks a crawler to come back while the directory is offline', async () => {
			const answer = await get(artistCard, { mbid: '0b9f7c1e-2d3a-4e5f-8a6b-7c8d9e0f1a2b' }, offline);

			expect(answer).toMatchObject({ status: 503 });
			expect(answer instanceof Response && answer.headers.get('retry-after')).toBe('60');
		});

		it('is a 404 for an artist no set credits, or an address that is no MusicBrainz ID', async () => {
			expect(await get(artistCard, { mbid: '5e6f7a8b-9c0d-4e1f-a2b3-c4d5e6f7a8b9' })).toMatchObject({ status: 404 });
			expect(await get(artistCard, { mbid: 'ferrule' })).toMatchObject({ status: 404 });
		});
	});

	describe("a card's loop", () => {
		const making = { pauseOgClips: false };

		/** What `route` answers for the loop at `path`, asked for `range`, or the error it throws. */
		const serve = async (route: typeof loop | typeof djLoop, path: string, range?: string) =>
			callRoute(route, {
				app: { ...t, clips },
				params: { did: path.split('/')[3], version: path.slice(path.lastIndexOf('/') + 1, -'.mp4'.length) },
				request: new Request(`https://localnetwork.test${path}`, { headers: range ? { range } : {} }),
				url: path
			}).catch((cause: unknown) => cause);

		it("is made in the background when a DJ's card is drawn, then served whole and in ranges until their account goes", async () => {
			const current = await retagged('Looped');
			const shown = cardPaths.performer({ kind: 'dj', did: DJ }, current.cid);

			await get(djCard, { did: DJ, cid: current.cid }, {}, making);
			await clips.idle();
			const path = loopOf(shown)!;

			expect(path).toMatch(new RegExp(`^/og/dj/${DJ}/loops/[0-9a-f]+\\.mp4$`));
			expect(await serve(djLoop, path)).toMatchObject({ status: 200 });
			expect(await serve(djLoop, path, 'bytes=0-3')).toMatchObject({ status: 206 });

			await f.managersAre('deactivated', 'active');
			expect(await serve(djLoop, path)).toMatchObject({ status: 404 });
			await f.managersAre('deleted', 'active');
			expect(await serve(djLoop, path)).toMatchObject({ status: 410 });
		});

		it("is their page's video once it's made, and the page stays a profile", async () => {
			const current = await retagged('Looped page');
			const meta = profileMeta(SITE, await t.accounts.view(DJ), current, 'Neon Tide');
			const locals = (flags: Partial<Flags> = {}) => ({ app: { clips }, flags: { ...flagsOff, ...flags } });

			expect((await withLoop(locals(), meta)).video).toBeUndefined();
			await get(djCard, { did: DJ, cid: current.cid }, {}, making);
			await clips.idle();

			expect(await withLoop(locals(), meta)).toMatchObject({
				type: 'profile',
				video: { url: `${SITE}${loopOf(cardPaths.performer({ kind: 'dj', did: DJ }, current.cid))}` }
			});
			expect((await withLoop(locals({ pauseOgClips: true }), meta)).video).toBeUndefined();
		});

		it("is made for a set's card, under its DJ's address", async () => {
			await putSet(DJ, '3kset6', [{ trackName: 'Night Bus' }]);
			const sent = await get(djSetCard, { did: DJ, rkey: '3kset6', version: 'old' });

			if (!isRedirect(sent)) throw new Error(`expected a redirect, got ${sent.status}`);
			await get(
				djSetCard,
				{ did: DJ, rkey: '3kset6', version: sent.location.split('/').at(-1)!.replace('.png', '') },
				{},
				making
			);

			expect(loopOf(sent.location)).toMatch(new RegExp(`^/og/dj/${DJ}/loops/[0-9a-f]+\\.mp4$`));
		});

		it("is made for an unclaimed DJ's card, and served from the site's loops", async () => {
			const admin = await t.viewer(ADMIN);
			const party = await t.parties.start(admin, { basics: { name: 'Loop Night' }, avatar: 'keep', publish: true });
			const { dj } = await t.unclaimedDjs.add(admin, party, { name: 'DJ Loop', links: [] });
			await get(unclaimedDjCard, { rkey: dj.rkey, cid: dj.cid }, {}, { ...making, spacePages: true });
			await clips.idle();

			const path = loopOf(cardPaths.unclaimedDj(dj))!;
			expect(path).toMatch(/^\/og\/loops\/[0-9a-f]+\.mp4$/);
			expect(await serve(loop, path)).toMatchObject({ status: 200 });
			expect(
				await withLoop({ app: { clips }, flags: flagsOff }, unclaimedDjMeta(SITE, dj, `/dj/${dj.rkey}`))
			).toMatchObject({ type: 'video.other', video: { url: `${SITE}${path}` } });
			expect(await serve(loop, path.replace(/\w+\.mp4$/, 'missing.mp4'))).toMatchObject({ status: 404 });
		});

		it("is made for the site's card and an artist's, and the site's is the video of a page that shows it", async () => {
			const mbid = '9c3e1a2b-4d5f-4e6a-8b7c-0d1e2f3a4b5c';

			const supports = {
				artist: async () => ({ artist: { name: 'Ferrule', mbid, supports: 1, djCount: 1 }, tracks: [], djs: {} })
			};

			cards.cache.delete(cardPaths.site);
			await get(siteCard, {}, {}, making);
			await get(artistCard, { mbid }, { supports }, making);
			await clips.idle();
			const site = loopOf(cardPaths.site)!;

			expect(site).toMatch(/^\/og\/loops\/[0-9a-f]+\.mp4$/);
			expect(loopOf(cardPaths.artist(mbid))).toMatch(/^\/og\/loops\/[0-9a-f]+\.mp4$/);
			expect(
				await withLoop(
					{ app: { clips }, flags: flagsOff },
					pageMeta(SITE, { title: 'Local Network', description: 'Find DJs.', path: '/' })
				)
			).toMatchObject({ type: 'video.other', video: { url: `${SITE}${site}` } });
		});

		it("is made for a press kit's card, under its DJ's address", async () => {
			const image = await t.net.client(DJ).uploadBlob(await photo(1200, 630), 'image/jpeg');
			const kit = await f.publish(DJ, { photos: [{ image, alt: 'Neon Tide behind the decks' }] });

			await get(pressKitCard, { rkey: kit.rkey, cid: kit.cid }, {}, making);
			await clips.idle();

			expect(loopOf(cardPaths.pressKit(kit))).toMatch(new RegExp(`^/og/dj/${DJ}/loops/[0-9a-f]+\\.mp4$`));
		});

		it("isn't made while pauseOgClips is on, or for a card whose picture didn't load", async () => {
			const paused = await retagged('Loop paused');
			await get(djCard, { did: DJ, cid: paused.cid });

			const missing = await retagged('Loop picture missing');
			t.net.blobs.delete(missing.record.basics.avatar?.ref.$link ?? '');
			await get(djCard, { did: DJ, cid: missing.cid }, {}, making);
			await clips.idle();

			expect(loopOf(cardPaths.performer({ kind: 'dj', did: DJ }, paused.cid))).toBeUndefined();
			expect(loopOf(cardPaths.performer({ kind: 'dj', did: DJ }, missing.cid))).toBeUndefined();
		});
	});

	it("the site's is kept for a day", async () => {
		expect(await card(await get(siteCard, {}))).toBe('public, max-age=86400');
	});

	describe('while pauseOgCards is on', () => {
		const paused = { pauseOgCards: true };

		/** Where a route sent a request, and whether it kept a card at `path`: the site's card, keeping none, while paused. */
		const answer = (outcome: Outcome, path: string) => ({
			status: outcome.status,
			location: outcome instanceof Response ? outcome.headers.get('location') : null,
			kept: cards.kept(path) !== null
		});

		const SENT_TO_SITE_CARD = { status: 302, location: '/og/site.png', kept: false };

		it("sends a DJ's and a mix's card to the site's", async () => {
			const current = await retagged('Paused previews');
			const ref = { kind: 'dj', did: DJ } as const;

			expect(
				answer(await get(djCard, { did: DJ, cid: current.cid }, {}, paused), cardPaths.performer(ref, current.cid))
			).toEqual(SENT_TO_SITE_CARD);
			expect(
				answer(
					await get(djMixCard, { did: DJ, n: '1', cid: current.cid }, {}, paused),
					cardPaths.mix(ref, 1, current.cid)
				)
			).toEqual(SENT_TO_SITE_CARD);
		});

		it('still serves a card it kept before the pause', async () => {
			const current = await retagged('Kept previews');
			const params = { did: DJ, cid: current.cid };

			await get(djCard, params);

			expect(await card(await get(djCard, params, {}, paused))).toBe(HOURLY);
		});

		it("sends a set's and an unclaimed DJ's card to the site's", async () => {
			await putSet(DJ, '3kset5', [{ trackName: 'Paused previews' }]);
			const sent = await get(djSetCard, { did: DJ, rkey: '3kset5', version: 'old' }, {}, paused);

			if (!isRedirect(sent)) throw new Error(`expected a redirect, got ${sent.status}`);
			const version = sent.location.split('/').at(-1)!.replace('.png', '');

			expect(answer(await get(djSetCard, { did: DJ, rkey: '3kset5', version }, {}, paused), sent.location)).toEqual(
				SENT_TO_SITE_CARD
			);

			const admin = await t.viewer(ADMIN);
			const party = await t.parties.start(admin, { basics: { name: 'Paused' }, avatar: 'keep', publish: true });
			const { dj } = await t.unclaimedDjs.add(admin, party, { name: 'Paused Ada', links: [] });
			const on = { ...paused, spacePages: true };

			expect(
				answer(await get(unclaimedDjCard, { rkey: dj.rkey, cid: dj.cid }, {}, on), cardPaths.unclaimedDj(dj))
			).toEqual(SENT_TO_SITE_CARD);
		});

		it("sends a press kit's card to the site's", async () => {
			const kit = await f.publish(DJ, { headline: 'Paused previews' });

			expect(
				answer(
					await get(pressKitCard, { rkey: kit.rkey, cid: kit.cid }, {}, paused),
					`/og/press-kit/${kit.rkey}/${kit.cid}.png`
				)
			).toEqual(SENT_TO_SITE_CARD);
		});

		it("sends an artist's card to the site's without asking the directory", async () => {
			const mbid = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';

			const supports = {
				artist: async () => {
					throw new Error('asked the directory');
				}
			};

			expect(answer(await get(artistCard, { mbid }, { supports }, paused), `/og/artist/${mbid}.png`)).toEqual(
				SENT_TO_SITE_CARD
			);
		});

		it("still draws the site's card, kept for a day", async () => {
			cards.cache.delete('/og/site.png');

			expect(await card(await get(siteCard, {}, {}, paused))).toBe('public, max-age=86400');
		});
	});
});
