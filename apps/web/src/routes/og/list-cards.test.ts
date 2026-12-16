import { imageSize } from 'image-size';
import { beforeEach, describe, expect, it } from 'vitest';
import ListCard from '#lib/og/cards/ListCard.svelte';
import SiteCard from '#lib/og/cards/SiteCard.svelte';
import { SERVED } from '#lib/og/style.ts';
import { HappyViewError } from '#lib/server/happyview/client.ts';
import { silentLogger } from '#lib/server/logger.ts';
import { chartsCard, LIST_CARDS } from '#lib/server/og/list-cards.ts';
import { cardPaths } from '#lib/server/og/paths.ts';
import { renderCard } from '#lib/server/og/render.ts';
import { cards } from '#lib/server/og/serve.ts';
import { flagsOff } from '#lib/testing/flags.ts';
import { djLink, showOf } from '#lib/testing/shows.ts';
import type { Charts, Flags } from '#lib/types.ts';
import { GET } from './list/[page].png/+server.ts';
import { GET as siteCard } from './site.png/+server.ts';

const CHARTS: Charts = {
	tracks: [{ key: 'night-bus', title: 'Night Bus', artist: 'Ferrule', artists: [{ name: 'Ferrule' }], supports: 4 }],
	artists: [{ name: 'Ferrule', supports: 4, djCount: 2 }],
	places: []
};

/** The directory, as the list pages read it, answering from CHARTS, two DJs in Berlin, and one show. */
const directory = {
	supports: { charts: async () => CHARTS, search: async () => CHARTS.artists },
	performers: {
		stats: async () => ({ total: 2, cityCount: 1, cities: [{ city: 'Berlin', country: 'DE', count: 2 }] })
	},
	shows: { upcoming: async () => ({ items: [showOf('a', djLink('did:plc:neon', 'neon.test', 'Neon Tide'))] }) }
};

/** A directory that's down. */
const offline = () => {
	throw new HappyViewError(503, 'offline');
};

const down: typeof directory = {
	supports: { charts: offline, search: offline },
	performers: { stats: offline },
	shows: { upcoming: offline }
};

/** What the card route answers an anonymous GET for `page` with, from `app`. */
const get = async (page: string, app = directory, flags: Partial<Flags> = {}): Promise<Response> =>
	// SAFETY: the route reads only params and locals.
	GET({ params: { page }, locals: { app, log: silentLogger, flags: { ...flagsOff, ...flags } } } as never);

beforeEach(() => cards.cache.clear());

describe("a list page's card", () => {
	it.each(Object.keys(LIST_CARDS))("draws the %s page's, kept an hour", async (page) => {
		const answer = await get(page);

		expect(answer.headers.get('cache-control')).toBe('public, max-age=3600');
		expect(imageSize(new Uint8Array(await answer.arrayBuffer()))).toMatchObject({ type: 'png', ...SERVED });
	});

	it('draws what the charts list, and serves it again without asking the directory', async () => {
		const drawn = await get('charts');

		expect(new Uint8Array(await drawn.arrayBuffer())).toEqual(await renderCard(ListCard, chartsCard(CHARTS)));
		expect(await get('charts', down)).toMatchObject({ status: 200 });
	});

	it('asks a crawler to come back in a minute while the directory is down, and keeps nothing', async () => {
		const answer = await get('shows', down);

		expect(answer).toMatchObject({ status: 503 });
		expect(answer.headers.get('retry-after')).toBe('60');
		expect(cards.kept(cardPaths.list('shows'))).toBeNull();
	});

	it("sends a crawler to the site's card without asking the directory while drawing is paused", async () => {
		const answer = await get('djs', down, { pauseOgCards: true });

		expect(answer).toMatchObject({ status: 302 });
		expect(answer.headers.get('location')).toBe(cardPaths.site);
	});

	it('is a 404 for a page without a list card', async () => {
		await expect(get('admin')).rejects.toMatchObject({ status: 404 });
		await expect(get('toString')).rejects.toMatchObject({ status: 404 });
	});
});

describe("the site's card", () => {
	// SAFETY: the route reads only locals.
	const site = (app: typeof directory) => siteCard({ locals: { app, log: silentLogger, flags: flagsOff } } as never);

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
