import { expect, it } from 'vitest';
import { ActorSearch, TERN } from '#lib/server/actor-search.ts';
import { silentLogger } from '#lib/server/logger.ts';
import { RateLimiter } from '#lib/server/rate-limit.ts';
import { ada } from '#lib/testing/requests.ts';
import { callRoute } from '#lib/testing/route-event.ts';
import { GET } from './+server.ts';

const BLUESKY_MODERATION = 'did:plc:ar7c4by46qjdydhdevvrndac';

/** What tern knows: two accounts in good standing, one Bluesky took down, and one that hides from signed-out visitors. */
const TERN_ACCOUNTS = [
	{ did: 'did:plc:neon', handle: 'neontide.test', displayName: 'Neon Tide', labels: [] },
	{
		did: 'did:plc:nebula',
		handle: 'nebula.test',
		labels: [{ src: BLUESKY_MODERATION, val: '!takedown', cts: '2026-11-01T00:00:00.000Z' }]
	},
	{
		did: 'did:plc:nell',
		handle: 'nell.test',
		labels: [{ src: 'did:plc:nell', val: '!no-unauthenticated', cts: '2026-11-01T00:00:00.000Z' }]
	},
	{ did: 'did:plc:nightshift', handle: 'nightshift.test' }
];

/** tern over the accounts above, by handle or name prefix, counting what it's asked. */
function stubTern() {
	const asked: Request[] = [];

	const fetch: typeof globalThis.fetch = async (input, init) => {
		const request = new Request(input, init);
		asked.push(request);
		const q = new URL(request.url).searchParams.get('q') ?? '';

		return Response.json({
			actors: TERN_ACCOUNTS.filter((actor) =>
				[actor.handle, actor.displayName ?? ''].some((name) => name.toLowerCase().startsWith(q))
			)
		});
	};

	return { asked, fetch };
}

/** The app's services with a real ActorSearch over the stubbed tern, allowing `searches` a burst per address. */
function app(tern: ReturnType<typeof stubTern>, searches = 60) {
	return {
		limits: { search: new RateLimiter(searches, 2) },
		actorSearch: new ActorSearch({
			logger: silentLogger,
			service: TERN,
			userAgent: 'localnetwork/0.0.1 (+https://localnetwork.computer)',
			fetch: tern.fetch
		})
	};
}

it('suggests accounts from tern, cached privately, and never one Bluesky took down', async () => {
	const tern = stubTern();
	const response = await callRoute(GET, { app: app(tern), url: '/api/actors?q=ne', viewer: ada });

	expect(response.headers.get('cache-control')).toBe('private, max-age=300');
	// The answer depends on whether the viewer is signed in, so the browser's cache keys on the session cookie.
	expect(response.headers.get('vary')).toBe('cookie');
	expect(await response.json()).toEqual({
		actors: [
			{ did: 'did:plc:neon', handle: 'neontide.test', displayName: 'Neon Tide' },
			{ did: 'did:plc:nell', handle: 'nell.test' }
		]
	});
	const [request] = tern.asked;
	// Checks the alias tern answers, which actor-search.ts's own ast-grep-ignore allows.
	// ast-grep-ignore: no-direct-pds-read
	expect(request.url).toBe('https://typeahead.cove.town/xrpc/app.bsky.actor.searchActorsTypeahead?q=ne&limit=10');
	expect(request.headers.get('user-agent')).toBe('localnetwork/0.0.1 (+https://localnetwork.computer)');
});

it('leaves out accounts that asked not to be shown to signed-out visitors, from the same cached answer', async () => {
	const tern = stubTern();
	const services = app(tern);

	expect(await (await callRoute(GET, { app: services, url: '/api/actors?q=ne', viewer: null })).json()).toEqual({
		actors: [{ did: 'did:plc:neon', handle: 'neontide.test', displayName: 'Neon Tide' }]
	});
	expect(await (await callRoute(GET, { app: services, url: '/api/actors?q=ne', viewer: ada })).json()).toEqual({
		actors: [
			{ did: 'did:plc:neon', handle: 'neontide.test', displayName: 'Neon Tide' },
			{ did: 'did:plc:nell', handle: 'nell.test' }
		]
	});
	expect(tern.asked).toHaveLength(1);
});

it('finds nothing without a query, and asks tern nothing', async () => {
	const tern = stubTern();
	const response = await callRoute(GET, { app: app(tern), url: '/api/actors' });

	expect(await response.json()).toEqual({ actors: [] });
	expect(tern.asked).toHaveLength(0);
});

it('finds nothing, with a 429, once an address searches too often', async () => {
	const tern = stubTern();
	const response = await callRoute(GET, { app: app(tern, 0), url: '/api/actors?q=neon' });

	expect(response.status).toBe(429);
	expect(await response.json()).toEqual({ actors: [] });
	expect(tern.asked).toHaveLength(0);
});
