import { describe, expect, it, vi } from 'vitest';
import { ActorSearch, TERN } from './actor-search';
import { silentLogger } from './logger';
import { writtenLog } from './testing/written-log';

const neon = {
	did: 'did:plc:neon',
	handle: 'neon.bsky.social',
	displayName: 'Neon Tide',
	avatar: 'https://cdn.bsky.app/img/avatar/plain/did:plc:neon/abc@jpeg'
};

const MODERATION = 'did:plc:ar7c4by46qjdydhdevvrndac';

const userAgent = 'localnetwork/test (+https://localnetwork.computer)';

const signedIn = { signedIn: true };

/** An ActorSearch asking tern, whose answer to every query is `actors`. */
function searchOver(actors: object[], now = () => Date.parse('2026-12-02T12:00:00Z')) {
	const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json({ actors }));

	return { fetch, search: new ActorSearch({ logger: silentLogger, service: TERN, userAgent, fetch, now }) };
}

/** An account in tern's answer with these labels on it. */
const labelled = (handle: string, ...labels: object[]) => ({
	did: `did:plc:${handle}`,
	handle: `${handle}.test`,
	labels
});

describe('ActorSearch', () => {
	it('asks tern for ten accounts as localnetwork, shows five, keeps only Bluesky avatars, and answers repeats from memory', async () => {
		const others = Array.from({ length: 6 }, (_, i) => ({ did: `did:plc:n${i}`, handle: `n${i}.test` }));

		const { fetch, search } = searchOver([
			neon,
			{
				did: 'did:plc:nell',
				handle: 'nell.test',
				displayName: '  ',
				avatar: 'https://tracker.example/pixel.gif',
				viewer: {}
			},
			...others
		]);

		expect(await search.search(' @NE ', signedIn)).toEqual([
			neon,
			{ did: 'did:plc:nell', handle: 'nell.test', displayName: undefined, avatar: undefined },
			...others.slice(0, 3).map((actor) => ({ ...actor, displayName: undefined, avatar: undefined }))
		]);

		const [input, init] = fetch.mock.calls[0];
		const url = new URL(input instanceof Request ? input.url : input);
		expect(`${url.origin}${url.pathname}`).toBe(
			// Checks the alias tern answers, which actor-search.ts's own ast-grep-ignore allows.
			// ast-grep-ignore: no-direct-pds-read
			'https://typeahead.cove.town/xrpc/app.bsky.actor.searchActorsTypeahead'
		);
		expect(Object.fromEntries(url.searchParams)).toEqual({ q: 'ne', limit: '10' });
		expect(new Headers(init?.headers).get('user-agent')).toBe(userAgent);

		await search.search('ne', signedIn);
		expect(fetch).toHaveBeenCalledTimes(1);
	});

	it('asks the service ACTOR_SEARCH names instead of tern', async () => {
		const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json({ actors: [] }));
		await new ActorSearch({ logger: silentLogger, service: 'https://appview.example', userAgent, fetch }).search(
			'ne',
			signedIn
		);

		const [input] = fetch.mock.calls[0];
		expect(new URL(input instanceof Request ? input.url : input).origin).toBe('https://appview.example');
	});

	it("leaves out accounts Bluesky's moderation took down, suspended or hides, and no one else's say-so", async () => {
		const at = '2026-11-01T00:00:00.000Z';

		const { search } = searchOver([
			labelled('taken', { src: MODERATION, val: '!takedown', cts: at }),
			labelled('suspended', { src: MODERATION, val: '!suspend', cts: at }),
			labelled('hidden', { src: MODERATION, val: '!hide', cts: at }),
			labelled('elsewhere', { src: 'did:plc:somelabeler', val: '!takedown', cts: at }),
			labelled('warned', { src: MODERATION, val: '!warn', cts: at }),
			labelled(
				'back',
				{ src: MODERATION, val: '!takedown', cts: at },
				{ src: MODERATION, val: '!takedown', cts: '2026-11-02T00:00:00.000Z', neg: true }
			),
			labelled('lapsed', { src: MODERATION, val: '!takedown', cts: at, exp: '2026-12-01T00:00:00.000Z' }),
			labelled(
				'again',
				{ src: MODERATION, val: '!takedown', cts: '2026-11-03T00:00:00.000Z' },
				{ src: MODERATION, val: '!takedown', cts: at, neg: true }
			)
		]);

		expect((await search.search('ne', signedIn)).map((actor) => actor.handle)).toEqual([
			'elsewhere.test',
			'warned.test',
			'back.test',
			'lapsed.test'
		]);
	});

	it('shows signed-out visitors only accounts that let them see it, from one answer', async () => {
		const { fetch, search } = searchOver([
			labelled('private', { src: 'did:plc:private', val: '!no-unauthenticated', cts: '2026-11-01T00:00:00.000Z' }),
			labelled('claimed', { src: 'did:plc:somelabeler', val: '!no-unauthenticated', cts: '2026-11-01T00:00:00.000Z' })
		]);

		expect((await search.search('ne', { signedIn: false })).map((actor) => actor.handle)).toEqual(['claimed.test']);
		expect((await search.search('ne', signedIn)).map((actor) => actor.handle)).toEqual([
			'private.test',
			'claimed.test'
		]);
		expect(fetch).toHaveBeenCalledTimes(1);
	});

	it('asks again once an answer is ten minutes old, and forgets the oldest past 500 searches', async () => {
		let now = 0;
		const { fetch, search } = searchOver([], () => now);

		await search.search('ne', signedIn);
		now = 10 * 60_000;
		await search.search('ne', signedIn);
		expect(fetch).toHaveBeenCalledTimes(2);

		for (let i = 0; i < 500; i++) await search.search(`term${i}`, signedIn);
		expect(fetch).toHaveBeenCalledTimes(502);
		await search.search('term499', signedIn);
		expect(fetch).toHaveBeenCalledTimes(502);
		await search.search('ne', signedIn);
		expect(fetch).toHaveBeenCalledTimes(503);
	});

	it('asks nothing for a DID or a link, which name their account already', async () => {
		const { fetch, search } = searchOver([neon]);

		expect(await search.search('did:plc:neon', signedIn)).toEqual([]);
		expect(await search.search('https://localnetwork.computer/act/neon', signedIn)).toEqual([]);
		expect(fetch).not.toHaveBeenCalled();
	});

	it('finds nothing for a letter, with the search off, or when tern fails', async () => {
		const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response('down', { status: 502 }));
		const { logger, notes } = writtenLog('warn');

		expect(
			await new ActorSearch({ logger: silentLogger, service: TERN, userAgent, fetch }).search('n', signedIn)
		).toEqual([]);
		expect(await new ActorSearch({ logger: silentLogger, userAgent, fetch }).search('neon', signedIn)).toEqual([]);
		expect(fetch).not.toHaveBeenCalled();

		expect(await new ActorSearch({ logger, service: TERN, userAgent, fetch }).search('neon', signedIn)).toEqual([]);
		expect(notes()).toEqual([expect.objectContaining({ message: 'actor typeahead failed', term: 'neon' })]);
	});
});
