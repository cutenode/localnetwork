import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { imageSize } from 'image-size';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import SiteCard from '#lib/og/cards/SiteCard.svelte';
import { SERVED } from '#lib/og/style.ts';
import { HappyViewError } from '#lib/server/happyview/client.ts';
import { silentLogger } from '#lib/server/logger.ts';
import { SpaceUnavailableError } from '#lib/server/sync/space-reader.ts';
import { createClipStore } from '#lib/server/og/clips.ts';
import { chartsCard, LIST_CARDS, showsCard } from '#lib/server/og/list-cards.ts';
import { storedListLoop } from '#lib/server/og/list-loop.ts';
import { cardPaths, clipPaths } from '#lib/server/og/paths.ts';
import { renderCard } from '#lib/server/og/render.ts';
import { cards } from '#lib/server/og/serve.ts';
import { flagsOff } from '#lib/testing/flags.ts';
import { djLink, showOf } from '#lib/testing/shows.ts';
import type { Charts, Flags } from '#lib/types.ts';
import { GET } from './list/[page].png/+server.ts';
import { GET as listLoop } from './list/[page]/[version].mp4/+server.ts';
import { GET as siteCard } from './site.png/+server.ts';

const CHARTS: Charts = {
	tracks: [{ key: 'night-bus', title: 'Night Bus', artist: 'Ferrule', artists: [{ name: 'Ferrule' }], supports: 4 }],
	artists: [{ name: 'Ferrule', supports: 4, djCount: 2 }],
	places: []
};

const SHOW = showOf('a', djLink('did:plc:neon', 'neon.test', 'Neon Tide'));

/** A party's event listed tomorrow, which lists show only while spacePages is on. */
const EVENT = {
	uri: 'at://did:plc:root/computer.localnetwork.event/3lfe',
	space: 'at:space/party',
	rkey: '3lfe',
	record: { name: 'Members Only', startsAt: '2026-11-08T23:00:00+01:00' },
	venue: { name: 'Tresor', skey: '3lfv', geo: null, address: {} },
	standing: { confirmed: true }
};

/**
 * The directory and the app, as the list pages read them, answering from CHARTS, two DJs in Berlin, SHOW and EVENT, with
 * the flags of someone signed out.
 */
const directory = {
	flags: { evaluate: async (_did: string | null) => flagsOff },
	events: { listed: async () => [EVENT] },
	parties: { bySpace: async () => ({ skey: '3lfp', basics: { name: 'Night Shift' } }) },
	supports: { charts: async () => CHARTS, search: async () => CHARTS.artists },
	performers: {
		stats: async () => ({ total: 2, cityCount: 1, cities: [{ city: 'Berlin', country: 'DE', count: 2 }] })
	},
	shows: { upcoming: async () => ({ items: [SHOW] }) }
};

/** A directory that's down. */
const offline = () => {
	throw new HappyViewError(503, 'offline');
};

const down: typeof directory = {
	...directory,
	supports: { charts: offline, search: offline },
	performers: { stats: offline },
	shows: { upcoming: offline }
};

let dir: string;

let clips: ReturnType<typeof createClipStore>;

/**
 * What the card route answers an anonymous GET for `page` with, from `app` and the test's clips, with clips paused
 * unless `flags` say otherwise: a loop takes seconds to draw.
 */
const get = async (page: string, app = directory, flags: Partial<Flags> = {}): Promise<Response> =>
	// SAFETY: the route reads only params and locals.
	GET({
		params: { page },
		locals: { app: { ...app, clips }, log: silentLogger, flags: { ...flagsOff, pauseOgClips: true, ...flags } }
	} as never);

beforeEach(async () => {
	cards.cache.clear();
	dir = await mkdtemp(join(tmpdir(), 'og-list-'));
	// ffmpeg's stand-in, which CI's runners don't have: it writes the list of frames it was given as the clip.
	await writeFile(join(dir, 'ffmpeg'), '#!/bin/sh\nfor last; do :; done\ncp frames.txt "$last"\n');
	await chmod(join(dir, 'ffmpeg'), 0o755);
	clips = createClipStore({
		dir: join(dir, 'clips'),
		budget: 1_000_000,
		logger: silentLogger,
		ffmpeg: join(dir, 'ffmpeg')
	});
});

afterEach(async () => {
	await clips.idle();
	await rm(dir, { recursive: true, force: true });
});

describe("a list page's card", () => {
	it.each(Object.keys(LIST_CARDS))("draws the %s page's, kept an hour", async (page) => {
		const answer = await get(page);

		expect(answer.headers.get('cache-control')).toBe('public, max-age=3600');
		expect(imageSize(new Uint8Array(await answer.arrayBuffer()))).toMatchObject({ type: 'png', ...SERVED });
	});

	it('draws what the charts list, and serves it again without asking the directory', async () => {
		const drawn = await get('charts');

		expect(new Uint8Array(await drawn.arrayBuffer())).toEqual(
			await renderCard(LIST_CARDS.charts.card, chartsCard(CHARTS))
		);
		expect(await get('charts', down)).toMatchObject({ status: 200 });
	});

	it('lists what the Shows page shows someone signed out, even for a viewer with more flags on', async () => {
		const flagged = await get('shows', directory, { spacePages: true });

		expect(new Uint8Array(await flagged.arrayBuffer())).toEqual(
			await renderCard(LIST_CARDS.shows.card, showsCard([SHOW]))
		);

		// The event is there for anyone once spacePages is on for everyone.
		cards.cache.clear();
		const everyone = { ...directory, flags: { evaluate: async () => ({ ...flagsOff, spacePages: true }) } };
		const listed = await get('shows', everyone);

		expect(new Uint8Array(await listed.arrayBuffer())).not.toEqual(
			await renderCard(LIST_CARDS.shows.card, showsCard([SHOW]))
		);
	});

	it('asks a crawler to come back in a minute while the directory is down, and keeps nothing', async () => {
		const answer = await get('shows', down);

		expect(answer).toMatchObject({ status: 503 });
		expect(answer.headers.get('retry-after')).toBe('60');
		expect(cards.kept(cardPaths.list('shows'))).toBeNull();
	});

	it("fails rather than draw part of the Shows list while a party's space can't be read, and keeps nothing", async () => {
		const partyDown = {
			...directory,
			flags: { evaluate: async () => ({ ...flagsOff, spacePages: true }) },
			events: {
				// As EventService.listed does: a party it can't read is left out only for a caller that notes it.
				listed: async (_venue?: string, unreadable?: Set<string>) => {
					if (!unreadable) throw new SpaceUnavailableError('at:space/party', new Error('down'));
					unreadable.add('at:space/party');

					return [];
				}
			}
		};

		await expect(get('shows', partyDown)).rejects.toBeInstanceOf(SpaceUnavailableError);
		expect(cards.kept(cardPaths.list('shows'))).toBeNull();
	});

	it("sends a crawler to the site's card without asking the directory while drawing is paused", async () => {
		const answer = await get('djs', down, { pauseOgCards: true });

		expect(answer).toMatchObject({ status: 302 });
		expect(answer.headers.get('location')).toBe(cardPaths.site);
	});

	// Drawing the loop's 48 frames takes seconds.
	it("makes a page's loop once its card is drawn, then names it as the page's video and serves it", async () => {
		const path = clipPaths.list('charts', chartsCard(CHARTS));
		await get('charts', directory, { pauseOgClips: false });
		await clips.idle();

		expect(await storedListLoop({ clips }, 'charts')).toBe(path);
		const version = path.slice(path.lastIndexOf('/') + 1, -'.mp4'.length);

		// SAFETY: the route reads only params, locals, the request and its address.
		const answer = await listLoop({
			params: { page: 'charts', version },
			locals: { app: { clips } },
			request: new Request(`https://localnetwork.test${path}`),
			url: new URL(`https://localnetwork.test${path}`)
		} as never);

		expect(answer).toMatchObject({ status: 200 });
		expect(answer.headers.get('content-type')).toBe('video/mp4');
	}, 60_000);

	it('makes no loop while clips are paused, so the page names none', async () => {
		await get('charts', directory, { pauseOgClips: true });
		await clips.idle();

		expect(await storedListLoop({ clips }, 'charts')).toBeUndefined();
	});

	it('is a 404 for a page without a list card', async () => {
		await expect(get('admin')).rejects.toMatchObject({ status: 404 });
		await expect(get('toString')).rejects.toMatchObject({ status: 404 });
	});
});

describe("the site's card", () => {
	// SAFETY: the route reads only locals. Loops are paused, as the cards test makes them.
	const site = (app: typeof directory) =>
		siteCard({ locals: { app, log: silentLogger, flags: { ...flagsOff, pauseOgClips: true } } } as never);

	it('says how many DJs are listed where, kept a day', async () => {
		const answer = await site(directory);

		expect(answer.headers.get('cache-control')).toBe('public, max-age=86400');
		expect(new Uint8Array(await answer.arrayBuffer())).toEqual(
			await renderCard(SiteCard, { listed: { djs: 2, cities: 1 } })
		);
	});

	it('is drawn without them while the directory is down, and kept 10 minutes', async () => {
		const answer = await site(down);

		expect(answer.headers.get('cache-control')).toBe('public, max-age=600');
		expect(new Uint8Array(await answer.arrayBuffer())).toEqual(await renderCard(SiteCard, { listed: null }));
	});
});
