import { describe, expect, it } from 'vitest';
import { silentLogger } from './logger';
import { PlyrClient } from './plyr';

const URI = 'at://did:plc:dj/fm.plyr.track/3mylmqbui5222';

const CID = 'bafyreihrc5vnkuv5mfz3szvu4bfrtucsxvpu5ms7thsuyfwexmx5gpoyzm';

/**
 * What plyr.fm's /tracks/by-uri and /tracks/<id> answer (both redirect to fm.plyr.unspecced.getTrack), cut down to what
 * the client reads plus a few it ignores.
 */
const track = (extra: Partial<{ legacy_id: number | null; record: { uri: string; cid: string } | null }> = {}) => ({
	object: 'track',
	id: 'trk_dj.3mylmqbui5222',
	legacy_id: 1567,
	record: { uri: URI, cid: CID, collection: 'fm.plyr.track', rkey: '3mylmqbui5222' },
	metadata: { title: 'Tidal Hours', artist_name: 'neon.test' },
	access: { visibility: 'public', gate: null, space_uri: null, download_policy: 'open' },
	...extra
});

/** A plyr.fm that answers each path from `routes`, 404s anything else, and records what it was asked. */
function plyr(routes: Record<string, () => Response>) {
	const asked: string[] = [];

	const fetch: typeof globalThis.fetch = async (input) => {
		const url = new URL(input instanceof Request ? input.url : input);
		const path = url.pathname + url.search;
		asked.push(path);

		return routes[path]?.() ?? Response.json({ error: 'NotFound' }, { status: 404 });
	};

	return { asked, fetch };
}

const byUri = `/tracks/by-uri?uri=${encodeURIComponent(URI)}`;

describe('PlyrClient', () => {
	it("finds a track's ID by its record, and none for one uploaded after plyr's records", async () => {
		const { fetch } = plyr({ [byUri]: () => Response.json(track()) });

		expect(await new PlyrClient(silentLogger, fetch).id(URI)).toBe(1567);

		const { fetch: newer } = plyr({ [byUri]: () => Response.json(track({ legacy_id: null })) });

		expect(await new PlyrClient(silentLogger, newer).id(URI)).toBeNull();
	});

	it('reads a track plyr.fm keeps from view as having no ID', async () => {
		for (const status of [401, 402]) {
			const { fetch } = plyr({ [byUri]: () => new Response('{}', { status }) });

			expect(await new PlyrClient(silentLogger, fetch).id(URI)).toBeNull();
		}
	});

	it("reads a track plyr.fm doesn't have as no ID, and reuses answers for a few minutes", async () => {
		let now = 0;
		const { fetch, asked } = plyr({});
		const client = new PlyrClient(silentLogger, fetch, () => now);

		expect(await client.id(URI)).toBeNull();
		expect(await client.id(URI)).toBeNull();
		expect(asked).toHaveLength(1);

		now += 5 * 60_000;
		await client.id(URI);
		expect(asked).toHaveLength(2);
	});

	it("doesn't keep a failure, so the next play asks again", async () => {
		for (const answer of [() => new Response('down', { status: 500 }), () => Response.json({ legacy_id: 'x' })]) {
			const { fetch, asked } = plyr({ [byUri]: answer });
			const client = new PlyrClient(silentLogger, fetch);

			expect(await client.id(URI)).toBeNull();
			expect(await client.id(URI)).toBeNull();
			expect(asked).toEqual([byUri, byUri]);
		}
	});

	it("finds a track's record by its ID, and none it hasn't written or can't name", async () => {
		const { fetch, asked } = plyr({
			'/tracks/1567': () => Response.json(track()),
			'/tracks/1': () => Response.json(track({ record: null })),
			'/tracks/2': () => Response.json({ legacy_id: 2 }),
			'/tracks/3': () => new Response('down', { status: 500 })
		});

		const client = new PlyrClient(silentLogger, fetch);

		expect(await client.record('1567')).toEqual({ uri: URI, cid: CID });

		for (const id of ['1', '2', '3', '404']) expect(await client.record(id)).toBeNull();
		expect(asked).toEqual(['/tracks/1567', '/tracks/1', '/tracks/2', '/tracks/3', '/tracks/404']);
	});

	it('forgets the oldest answer past its limit', async () => {
		const { fetch, asked } = plyr({});
		const client = new PlyrClient(silentLogger, fetch);

		for (let i = 0; i <= 200; i++) await client.id(`at://did:plc:dj/fm.plyr.track/${i}`);
		await client.id('at://did:plc:dj/fm.plyr.track/200');
		expect(asked).toHaveLength(201);

		await client.id('at://did:plc:dj/fm.plyr.track/0');
		expect(asked).toHaveLength(202);
	});
});
