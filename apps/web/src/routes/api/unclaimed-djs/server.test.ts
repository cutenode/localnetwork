import { afterEach, beforeEach, expect, it } from 'vitest';
import { RateLimiter } from '#lib/server/rate-limit.ts';
import { createTestServices, ROOT } from '#lib/server/testing/core.ts';
import { callRoute } from '#lib/testing/route-event.ts';
import type { Viewer } from '#lib/types.ts';
import type { AddUnclaimedDjResponse, UnclaimedDjsResponse } from '#lib/unclaimed-djs.ts';
import { GET, POST } from './+server.ts';

const HOST = 'did:plc:host';

const ADA = 'did:plc:ada';

let t: Awaited<ReturnType<typeof createTestServices>>;

let host: Viewer;

let party: string;

beforeEach(async () => {
	t = await createTestServices({ capable: [HOST] });
	host = await t.viewer(HOST);
	party = await t.parties.start(host, { basics: { name: 'Night Shift' }, avatar: 'keep', publish: true });
});

afterEach(async () => {
	await t.audit.idle();
	await t.db.destroy();
});

const app = (searches = 60) => ({
	unclaimedDjs: t.unclaimedDjs,
	accounts: t.accounts,
	limits: { search: new RateLimiter(searches, 2) }
});

/** What a picker posts, or for a malformed one, a name that isn't text and no links. */
type AddBody = { party: string; name: string | number; links?: string[] };

const add = (body: AddBody, viewer: Viewer | null = host, flags = { spacePages: true }) =>
	callRoute(POST, {
		app: app(),
		viewer,
		flags,
		request: new Request('https://localnetwork.test/api/unclaimed-djs', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify(body)
		})
	});

const search = (query: string, searches?: number) =>
	callRoute(GET, { app: app(searches), url: `/api/unclaimed-djs?${query}`, flags: { spacePages: true } });

it('adds a DJ for a host, and gives the same DJ back to a later add with one of their links', async () => {
	// Act
	const first = await add({ party, name: 'DJ Ada', links: ['soundcloud.com/ada'] });
	const second = await add({ party, name: 'Ada', links: ['https://soundcloud.com/ada/'] });

	// Assert
	const added: AddUnclaimedDjResponse = await first.json();
	expect(added).toEqual({
		dj: {
			uri: expect.stringContaining('computer.localnetwork.performer.unclaimed'),
			rkey: expect.any(String),
			name: 'DJ Ada',
			links: [{ kind: 'soundcloud', url: 'https://soundcloud.com/ada' }],
			path: expect.stringMatching(/^\/dj\/\w+\/dj-ada$/)
		},
		reused: false
	});
	expect(await second.json()).toEqual({ ...added, reused: true });
});

it('finds DJs by name and by link, and finds nothing past the rate limit', async () => {
	// Arrange
	await add({ party, name: 'DJ Ada', links: ['soundcloud.com/ada'] });

	// Act
	const byName: UnclaimedDjsResponse = await (await search('q=ada')).json();
	const byLink: UnclaimedDjsResponse = await (await search('link=soundcloud.com%2Fada')).json();
	const limited = await search('q=ada', 0);

	// Assert
	expect(byName.djs.map(({ name }) => name)).toEqual(['DJ Ada']);
	expect(byLink.djs.map(({ name }) => name)).toEqual(['DJ Ada']);
	expect(limited.status).toBe(429);
	expect(await limited.json()).toEqual({ djs: [] });
});

it('offers the profile of a DJ who claimed theirs when a link is theirs, in one step', async () => {
	// Arrange
	const added: AddUnclaimedDjResponse = await (
		await add({ party, name: 'DJ Ada', links: ['soundcloud.com/ada'] })
	).json();

	if (!('dj' in added)) throw new Error(added.error);
	await t.accounts.recordLogin({
		did: ADA,
		handle: 'ada.test',
		pdsUrl: null,
		grantedScope: 'atproto',
		spacesCapable: true,
		publicWrites: false
	});
	await t.unclaimedDjs.markClaimed(added.dj.rkey, ADA);

	// Act
	const byLink: UnclaimedDjsResponse = await (await search('link=soundcloud.com%2Fada')).json();
	const again: AddUnclaimedDjResponse = await (await add({ party, name: 'Ada', links: ['soundcloud.com/ada'] })).json();

	// Assert
	expect(byLink.djs).toEqual([{ ...added.dj, path: '@ada.test' }]);
	expect(again).toEqual({ dj: { ...added.dj, path: '@ada.test' }, reused: true });
});

it('refuses someone signed out, a body that is not a DJ or not JSON, and someone who cannot manage the party', async () => {
	// Act
	const signedOut = await add({ party, name: 'DJ Ada', links: [] }, null);
	const malformed = await add({ party, name: 7 });

	const notJson = await callRoute(POST, {
		app: app(),
		viewer: host,
		flags: { spacePages: true },
		request: new Request('https://localnetwork.test/api/unclaimed-djs', { method: 'POST', body: 'DJ Ada' })
	});

	const stranger = await add({ party, name: 'DJ Ada', links: [] }, await t.viewer(ADA));

	// Assert
	expect([signedOut.status, malformed.status, notJson.status, stranger.status]).toEqual([401, 400, 400, 403]);
	expect(await malformed.json()).toEqual({ error: "Enter the DJ's name and links" });
	expect(await notJson.json()).toEqual({ error: "Enter the DJ's name and links" });
	expect(await stranger.json()).toEqual({ error: "You don't have permission to do that" });
});

it("lets a failure that isn't a refusal through, as a server error", async () => {
	t.net.failWrites(ROOT);

	await expect(add({ party, name: 'DJ Ada', links: ['soundcloud.com/ada'] })).rejects.toMatchObject({
		error: 'UpstreamFailure'
	});
});

it('is a 404 while spacePages is off', async () => {
	await expect(add({ party, name: 'DJ Ada', links: [] }, host, { spacePages: false })).rejects.toMatchObject({
		status: 404
	});
});
