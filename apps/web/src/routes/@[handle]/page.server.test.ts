import { afterEach, beforeEach, expect, it } from 'vitest';
import { COLLECTION } from '#lib/nsid.ts';
import { ADDRESS } from '#lib/places.ts';
import type { ResolvedIdentity } from '#lib/server/atproto/identity.ts';
import { silentLogger } from '#lib/server/logger.ts';
import { RateLimiter } from '#lib/server/rate-limit.ts';
import { DjService } from '#lib/server/services/dj.ts';
import { createTestServices } from '#lib/server/testing/core.ts';
import { liftedLabel, TAKEDOWN_REASON, takedownLabel } from '#lib/server/testing/labels.ts';
import { writtenLog } from '#lib/server/testing/written-log.ts';
import { callRoute, routeEvent } from '#lib/testing/route-event.ts';
import type { Viewer } from '#lib/types.ts';
import type { PageServerData } from './$types';
import { actions, load } from './+page.server.ts';

const MARA = 'did:plc:mara';

const OSKAR = 'did:plc:oskar';

const FAN = 'did:plc:fan';

const ADMIN = 'did:plc:admin';

let t: Awaited<ReturnType<typeof createTestServices>>;

beforeEach(async () => {
	t = await createTestServices({ admins: [ADMIN], capable: [FAN, MARA] });

	// Mara has a profile here; Oskar has only his account.
	await t.net.client(MARA).putRecord({
		collection: COLLECTION.profile,
		rkey: 'self',
		record: {
			$type: COLLECTION.profile,
			basics: { name: 'Mara Lind', location: { $type: ADDRESS, locality: 'Leipzig', country: 'DE' } },
			createdAt: '2026-10-30T00:00:00.000Z',
			updatedAt: '2026-10-30T00:00:00.000Z'
		}
	});
});

afterEach(async () => {
	await t.audit.idle();
	await t.db.destroy();
});

/** Accounts' handles, verified both ways, as the identity resolver reports them. */
const handles = new Map([
	[MARA, 'mara.test'],
	[OSKAR, 'oskar.test']
]);

/** An identity resolver over `handles`, with the PDS every account here is on. */
const identity = {
	resolve: async (did: string): Promise<ResolvedIdentity> => {
		if (!handles.has(did)) throw new Error(`could not resolve ${did}`);

		return { did, handle: handles.get(did) ?? null, pds: 'https://pds.test', signingKey: 'did:key:z', kemKey: null };
	},
	resolveHandle: async (handle: string) => [...handles].find(([, known]) => known === handle)?.[0] ?? null
};

/** The app, with the site's public URL, the identity resolver, DJs' own records, and room for `misses` misses. */
const app = (misses = 30) => ({
	...t,
	config: { publicUrl: 'https://localnetwork.test' },
	identity,
	dj: new DjService(t.indexedRepo, silentLogger),
	sets: t.sets,
	limits: { profileMisses: new RateLimiter(misses, misses / 600) }
});

it("shows a person's profile at their handle, with structured data for search engines", async () => {
	const { loadData, locals } = routeEvent({ app: app(), params: { handle: 'mara.test' }, url: '/@mara.test' });
	const data = await loadData<PageServerData>(load);

	expect(data).toMatchObject({ name: 'Mara Lind', account: { did: MARA, handle: 'mara.test' }, sets: undefined });
	expect(data.meta).toMatchObject({
		title: 'Mara Lind',
		description: 'Mara Lind, Leipzig, DE',
		url: 'https://localnetwork.test/@mara.test'
	});
	expect(locals).toMatchObject({ crawlerHead: expect.stringContaining('application/ld+json') });
});

it("shows a DJ's card and describes them as a performer, and anyone else as a person", async () => {
	const open = async () => {
		const { loadData, locals } = routeEvent({ app: app(), params: { handle: 'mara.test' }, url: '/@mara.test' });

		return { data: await loadData<PageServerData>(load), locals };
	};

	const person = await open();

	expect(person.locals).toMatchObject({
		crawlerHead: expect.stringContaining('"mainEntity":{"@type":"Person","name":"Mara Lind"')
	});
	expect(person.data.meta.image).toMatchObject({ url: 'https://localnetwork.test/og/site.png' });

	const { cid } = await t.net.client(MARA).putRecord({
		collection: COLLECTION.profile,
		rkey: 'self',
		record: {
			$type: COLLECTION.profile,
			basics: { name: 'Mara Lind', location: { $type: ADDRESS, locality: 'Leipzig', country: 'DE' } },
			performer: { genres: ['techno'] },
			createdAt: '2026-10-30T00:00:00.000Z',
			updatedAt: '2026-10-31T00:00:00.000Z'
		}
	});

	const dj = await open();

	expect(dj.locals).toMatchObject({
		crawlerHead: expect.stringContaining(
			'"dateModified":"2026-10-31T00:00:00.000Z","mainEntity":{"@type":"MusicGroup","name":"Mara Lind","url":"https://localnetwork.test/@mara.test","genre":["techno"]'
		)
	});
	expect(dj.data.meta.image).toMatchObject({
		url: `https://localnetwork.test/og/dj/${MARA}/${cid}.png`,
		alt: 'Mara Lind, a DJ from Leipzig'
	});
});

it("streams the sets a profile's mixes link, and asks for none when no mix links one", async () => {
	const set = {
		uri: `at://${MARA}/${COLLECTION.djSet}/3kset`,
		cid: 'bafyreigh2akiscaildcqabsyg3dfr6chu3fgpregiymsck7e7aqa4s52zy'
	};

	await t.net.client(MARA).putRecord({
		collection: COLLECTION.profile,
		rkey: 'self',
		record: {
			$type: COLLECTION.profile,
			basics: { name: 'Mara Lind', location: { $type: ADDRESS, locality: 'Leipzig', country: 'DE' } },
			performer: {
				mixes: [
					{ title: 'Warehouse', url: 'https://mixes.test/warehouse', set },
					{ title: 'Unlinked', url: 'https://mixes.test/unlinked' }
				]
			},
			createdAt: '2026-10-30T00:00:00.000Z',
			updatedAt: '2026-10-30T00:00:00.000Z'
		}
	});

	const linked = await routeEvent({
		app: app(),
		params: { handle: 'mara.test' },
		url: '/@mara.test'
	}).loadData<PageServerData>(load);

	const unlinked = await routeEvent({
		app: app(),
		params: { handle: 'oskar.test' },
		url: '/@oskar.test'
	}).loadData<PageServerData>(load);

	// Mara's mix names a set that was never published, so the directory has none to give.
	expect(await linked.sets).toEqual(new Map());
	expect(unlinked.sets).toBeUndefined();
});

it('shows an account without a profile by its handle, without structured data', async () => {
	const { loadData, locals } = routeEvent({ app: app(), params: { handle: 'oskar.test' }, url: '/@oskar.test' });
	const data = await loadData<PageServerData>(load);

	expect(data).toMatchObject({ profile: null, name: '@oskar.test' });
	expect(locals).toMatchObject({ crawlerHead: expect.not.stringContaining('application/ld+json') });
});

it('offers an inquiry to a listed DJ only once they turn on Take inquiries', async () => {
	const listing = {
		uri: `at://did:plc:root/computer.localnetwork.listing.profile/${MARA}`,
		cid: 'bafy',
		createdAt: '2026-10-30T00:00:00.000Z'
	};

	const listed = { ...app(), djListings: { get: async () => listing } };

	const profile = async (takesInquiries?: boolean) => {
		await t.net.client(MARA).putRecord({
			collection: COLLECTION.profile,
			rkey: 'self',
			record: {
				$type: COLLECTION.profile,
				basics: { name: 'Mara Lind' },
				performer: {},
				...(takesInquiries !== undefined && { takesInquiries }),
				createdAt: '2026-10-30T00:00:00.000Z',
				updatedAt: '2026-10-30T00:00:00.000Z'
			}
		});

		return routeEvent({ app: listed, params: { handle: 'mara.test' }, url: '/@mara.test' }).loadData<PageServerData>(
			load
		);
	};

	expect(await profile()).toMatchObject({ bookable: false });
	expect(await profile(false)).toMatchObject({ bookable: false });
	expect(await profile(true)).toMatchObject({ bookable: true });
});

it('streams what the tabs show, except to a link that opens a tab, which gets it with the page', async () => {
	const loadAt = (url: string) =>
		routeEvent({ app: app(), params: { handle: 'mara.test' }, url }).loadData<PageServerData>(load);

	const streamed = await loadAt('/@mara.test');
	const linked = await loadAt('/@mara.test?tab=sets');

	expect(streamed.dj).toBeInstanceOf(Promise);
	expect(linked).toMatchObject({ dj: [] });
});

it('sends a DID or a handle written another way to the canonical address, keeping the query', async () => {
	await expect(
		callRoute(load, { app: app(), params: { handle: MARA }, url: `/@${MARA}?tab=sets` })
	).rejects.toMatchObject({ status: 302, location: '/@mara.test?tab=sets' });
	await expect(
		callRoute(load, { app: app(), params: { handle: 'Mara.Test' }, url: '/@Mara.Test' })
	).rejects.toMatchObject({ status: 302, location: '/@mara.test' });
});

it('is a 404 for an address that names no account, and a 429 once a visitor has tried too many', async () => {
	const limited = app(1);

	await expect(
		callRoute(load, { app: limited, params: { handle: 'nobody.test' }, url: '/@nobody.test' })
	).rejects.toMatchObject({ status: 404 });
	await expect(
		callRoute(load, { app: limited, params: { handle: 'mara.test' }, url: '/@mara.test' })
	).rejects.toMatchObject({ status: 429 });
});

it("says an account isn't active, the same way whatever the reason, and that a deleted one was deleted", async () => {
	const loadMara = () => callRoute(load, { app: app(), params: { handle: 'mara.test' }, url: '/@mara.test' });
	const inactive = { status: 404, body: { title: "@mara.test isn't active" } };

	t.accountStatus.set(MARA, 'deactivated');
	await expect(loadMara()).rejects.toMatchObject(inactive);
	await t.accountStatuses.refresh();

	t.accountStatus.set(MARA, 'takendown');
	await t.accountStatuses.refresh();
	await expect(loadMara()).rejects.toMatchObject(inactive);

	t.accountStatus.set(MARA, 'deleted');
	await t.accountStatuses.refresh();
	await expect(loadMara()).rejects.toMatchObject({ status: 410, body: { title: '@mara.test was deleted' } });
});

it.each([
	['account', MARA],
	['profile', `at://${MARA}/${COLLECTION.profile}/self`]
])("hides a profile Bluesky's moderation service took down on its %s, telling only staff why", async (_, subject) => {
	const loadMara = async (viewer: Viewer | null = null) =>
		callRoute(load, { app: app(), viewer, params: { handle: 'mara.test' }, url: '/@mara.test' });

	t.labels.push(takedownLabel(subject));

	await expect(loadMara(await t.viewer(ADMIN))).rejects.toMatchObject({
		status: 404,
		body: { reason: TAKEDOWN_REASON }
	});

	for (const viewer of [null, await t.viewer(FAN)])
		await expect(loadMara(viewer)).rejects.toMatchObject({
			status: 404,
			body: { title: "@mara.test isn't active", reason: undefined }
		});
});

it("tells staff what the account's PDS says when that's what hides it", async () => {
	t.accountStatus.set(MARA, 'deactivated');

	await expect(
		callRoute(load, { app: app(), viewer: await t.viewer(ADMIN), params: { handle: 'mara.test' }, url: '/@mara.test' })
	).rejects.toMatchObject({ status: 404, body: { reason: "Hidden because the account's PDS says it's deactivated." } });
});

it('shows the profile again once the takedown is lifted', async () => {
	t.labels.push(takedownLabel(MARA));
	await expect(
		callRoute(load, { app: app(), params: { handle: 'mara.test' }, url: '/@mara.test' })
	).rejects.toMatchObject({
		status: 404
	});

	t.labels.push(liftedLabel(MARA));
	t.accountStatus.set(MARA, 'active');
	await t.accountStatuses.refresh();

	const data = await routeEvent({
		app: app(),
		params: { handle: 'mara.test' },
		url: '/@mara.test'
	}).loadData<PageServerData>(load);

	expect(data).toMatchObject({ name: 'Mara Lind' });
});

it("shows the profile again once its account is active again, and refuses to follow it while it isn't", async () => {
	t.accountStatus.set(MARA, 'deactivated');
	await expect(post('follow', await t.viewer(FAN))).rejects.toMatchObject({ status: 404 });

	t.accountStatus.set(MARA, 'active');
	await t.accountStatuses.refresh();

	const data = await routeEvent({
		app: app(),
		params: { handle: 'mara.test' },
		url: '/@mara.test'
	}).loadData<PageServerData>(load);

	expect(data).toMatchObject({ name: 'Mara Lind' });
});

/** The action `name` on `handle`'s page, as `viewer` posts it. */
const post = (name: keyof typeof actions, viewer: Viewer | null, handle = 'mara.test') =>
	callRoute(actions[name], { app: app(), viewer, params: { handle }, url: `/@${handle}?/${name}`, form: {} });

it("streams a profile's followers, and offers no Follow to its own account or to an account without a profile", async () => {
	const loadAs = async (viewer: Viewer | null, handle = 'mara.test') =>
		routeEvent({ app: app(), viewer, params: { handle }, url: `/@${handle}` }).loadData<PageServerData>(load);

	expect(await (await loadAs(null)).follow).toEqual({ followers: 0, following: false });
	expect((await loadAs(await t.viewer(MARA))).follow).toBeUndefined();
	expect((await loadAs(null, 'oskar.test')).follow).toBeUndefined();
});

it('follows a person, and unfollows them again', async () => {
	const fan = await t.viewer(FAN);
	const mara = await t.profiles.get(MARA);

	expect(await post('follow', fan)).toEqual({ followed: true });
	expect(await t.follows.state(mara!, FAN)).toEqual({ followers: 1, following: true });
	expect(await post('unfollow', fan)).toEqual({ followed: false });
	expect(await t.follows.state(mara!, FAN)).toEqual({ followers: 0, following: false });
});

it('sends someone signed out to sign in before following, and is a 404 for an account without a profile', async () => {
	for (const name of ['follow', 'unfollow'] as const) {
		await expect(post(name, null)).rejects.toMatchObject({
			status: 303,
			location: `/login?next=${encodeURIComponent(`/@mara.test?/${name}`)}`
		});
		await expect(post(name, await t.viewer(FAN), 'oskar.test')).rejects.toMatchObject({ status: 404 });
	}
});

it('refuses to let someone follow themselves', async () => {
	expect(await post('follow', await t.viewer(MARA))).toMatchObject({
		status: 400,
		data: { error: "You can't follow yourself" }
	});
});

/** Turns on Mara's DJ section, which makes her page one a promoter can save. */
async function maraDjs() {
	await t.net.client(MARA).putRecord({
		collection: COLLECTION.profile,
		rkey: 'self',
		record: {
			$type: COLLECTION.profile,
			basics: { name: 'Mara Lind', location: { $type: ADDRESS, locality: 'Leipzig', country: 'DE' } },
			performer: { genres: ['electro'] },
			createdAt: '2026-10-30T00:00:00.000Z',
			updatedAt: '2026-10-31T00:00:00.000Z'
		}
	});
}

it("offers Save on a DJ's page, but not on someone who doesn't DJ or on the DJ's own page", async () => {
	const loadAs = async (viewer: Viewer | null) =>
		(
			await routeEvent({
				app: app(),
				viewer,
				params: { handle: 'mara.test' },
				url: '/@mara.test'
			}).loadData<PageServerData>(load)
		).saved;

	await t.turnOn(FAN, 'promoter');
	expect(await loadAs(await t.viewer(FAN))).toBeNull();
	await maraDjs();
	expect(await loadAs(await t.viewer(FAN))).toBe(false);
	expect(await loadAs(await t.viewer(MARA))).toBeNull();
});

it("leaves Save off a DJ's page for someone who doesn't promote, and refuses their save", async () => {
	await maraDjs();
	const fan = await t.viewer(FAN);

	const page = await routeEvent({
		app: app(),
		viewer: fan,
		params: { handle: 'mara.test' },
		url: '/@mara.test'
	}).loadData<PageServerData>(load);

	expect(page.saved).toBeNull();
	expect(await post('plan', fan)).toMatchObject({ data: { error: expect.stringContaining('Turn on I put on shows') } });
});

it("leaves Save unknown when the viewer's planner can't be read, and logs it", async () => {
	await maraDjs();
	await t.turnOn(FAN, 'promoter');
	const { logger: log, notes } = writtenLog();

	// SAFETY: it inherits every member of the real service; only `saves` is its own.
	const planner = Object.assign(Object.create(t.planner) as typeof t.planner, {
		saves: async () => {
			throw new Error('space unreachable');
		}
	});

	const data = await routeEvent({
		app: { ...app(), planner },
		viewer: await t.viewer(FAN),
		params: { handle: 'mara.test' },
		url: '/@mara.test',
		log
	}).loadData<PageServerData>(load);

	expect(data.saved).toBeNull();
	expect(notes()).toContainEqual(expect.objectContaining({ level: 'debug', message: 'could not load planner' }));
});

it('saves a DJ to the planner, which their page then says, and removes them again', async () => {
	await maraDjs();
	await t.turnOn(FAN, 'promoter');
	const fan = await t.viewer(FAN);
	const saved = async () => (await t.planner.saves(fan)).map((save) => save.performer);

	const pageSays = async () =>
		(
			await routeEvent({
				app: app(),
				viewer: fan,
				params: { handle: 'mara.test' },
				url: '/@mara.test'
			}).loadData<PageServerData>(load)
		).saved;

	expect(await post('plan', fan)).toEqual({ success: 'Saved to your planner' });
	expect(await saved()).toEqual([`at://${MARA}/${COLLECTION.profile}/self`]);
	expect(await pageSays()).toBe(true);
	expect(await post('unplan', fan)).toEqual({ success: 'Removed from your planner' });
	expect(await saved()).toEqual([]);
	expect(await pageSays()).toBe(false);
});
