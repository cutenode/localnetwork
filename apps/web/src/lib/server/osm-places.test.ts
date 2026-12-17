import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type Db, openDatabase } from './db';
import { silentLogger } from './logger';
import { OsmPlaces } from './osm-places';
import { ELSEWHERE, fixtureOsmPlaces, NOMINATIM, osmFixtures, PHOTON } from './testing/osm';
import nominatim from './testing/osm/nominatim-w279780209.json' with { type: 'json' };
import photon from './testing/osm/photon-elsewhere.json' with { type: 'json' };

const NEW_YORK = { latE6: 40_712_800, lngE6: -73_950_000 };

describe('OsmPlaces', () => {
	let db: Db;
	beforeEach(async () => {
		db = await openDatabase(':memory:');
	});
	afterEach(async () => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
		await db.destroy();
	});

	it('searches Photon near the city for nightlife places, names itself, and reuses the answer briefly', async () => {
		let now = 0;
		const { asked, fetch } = osmFixtures();
		const places = fixtureOsmPlaces(db, fetch, () => now);

		expect(await places.search(' elsewhere ', NEW_YORK)).toEqual([
			{ osm: 'W279780209', name: 'Elsewhere', street: '599 Johnson Avenue', locality: 'Brooklyn', country: 'US' },
			{
				osm: 'N11102351594',
				name: 'Elsewhere',
				street: '101 West Worthington Avenue',
				locality: 'Charlotte',
				country: 'US'
			},
			{ osm: 'N12003166105', name: 'Elsewhere', street: 'Садовая-Каретная улица', locality: 'Москва', country: 'RU' }
		]);
		const [url] = asked;
		expect(url.origin + url.pathname).toBe(`${PHOTON}/api`);
		expect(url.searchParams.get('q')).toBe('elsewhere');
		expect([url.searchParams.get('lat'), url.searchParams.get('lon')]).toEqual(['40.71', '-73.95']);
		expect(url.searchParams.getAll('osm_tag')).toContain('amenity:nightclub');
		expect(url.searchParams.getAll('osm_tag')).toContain('amenity:music_venue');

		// The same search a few minutes later, typed another way, is answered from memory; ten minutes on, asked again.
		now = 9 * 60_000;
		await places.search('ELSEWHERE', NEW_YORK);
		expect(asked).toHaveLength(1);
		now = 11 * 60_000;
		await places.search('elsewhere', NEW_YORK);
		expect(asked).toHaveLength(2);
	});

	it('keeps the last 500 searches, dropping the oldest first', async () => {
		let now = 0;
		const { asked, fetch } = osmFixtures();
		const places = fixtureOsmPlaces(db, fetch, () => now);

		// A second apart, within Photon's budget, and all inside the ten minutes a search is kept.
		for (let n = 0; n <= 500; n++) {
			await places.search(`place ${n}`, NEW_YORK);
			now += 1_000;
		}

		expect(asked).toHaveLength(501);
		await places.search('place 1', NEW_YORK);
		expect(asked).toHaveLength(501);
		await places.search('place 0', NEW_YORK);
		expect(asked).toHaveLength(502);
	});

	it('leaves out Photon places with no name or country', async () => {
		const [named, nameless, countryless] = photon.features;

		const places = fixtureOsmPlaces(db, async () =>
			Response.json({
				features: [
					named,
					{ ...nameless, properties: { ...nameless.properties, name: undefined } },
					{ ...countryless, properties: { ...countryless.properties, countrycode: undefined } }
				]
			})
		);

		expect(await places.search('elsewhere', NEW_YORK)).toEqual([
			{ osm: 'W279780209', name: 'Elsewhere', street: '599 Johnson Avenue', locality: 'Brooklyn', country: 'US' }
		]);
	});

	it.each(['town', 'village', 'hamlet'])("takes a place's locality from its %s when it has no city", async (kind) => {
		const [found] = nominatim;

		const places = fixtureOsmPlaces(db, async () =>
			Response.json([{ ...found, address: { ...found.address, city: undefined, [kind]: 'Bushwick' } }])
		);

		expect((await places.lookup(ELSEWHERE))?.address.locality).toBe('Bushwick');
	});

	it("asks with the platform's fetch when given none", async () => {
		const { asked, fetch } = osmFixtures();
		vi.stubGlobal('fetch', fetch);

		const places = new OsmPlaces({
			db,
			logger: silentLogger,
			photon: PHOTON,
			nominatim: NOMINATIM,
			userAgent: 'test'
		});

		expect(await places.search('elsewhere', NEW_YORK)).toHaveLength(3);
		expect(asked).toHaveLength(1);
	});

	it('names the project as its contact in the User-Agent, on searches and lookups', async () => {
		const agents: (string | null)[] = [];
		const { fetch } = osmFixtures();

		const places = fixtureOsmPlaces(db, async (input, init) => {
			agents.push(new Headers(init?.headers).get('user-agent'));

			return fetch(input);
		});

		await places.search('elsewhere', NEW_YORK);
		await places.lookup(ELSEWHERE);
		expect(agents).toEqual(Array(2).fill('localnetwork/test (+https://localnetwork.computer)'));
	});

	it('asks Photon at most once a second after a burst of five, and finds nothing meanwhile', async () => {
		const { asked, fetch } = osmFixtures();
		const places = fixtureOsmPlaces(db, fetch, () => 0);

		for (const q of ['aa', 'bb', 'cc', 'dd', 'ee']) expect(await places.search(q, NEW_YORK)).toHaveLength(3);
		expect(await places.search('ff', NEW_YORK)).toEqual([]);
		expect(asked).toHaveLength(5);
	});

	it('waits for its turn at Photon when asked to, instead of finding nothing', async () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'Date'] });
		const at: number[] = [];
		const { fetch } = osmFixtures();

		const places = new OsmPlaces({
			db,
			logger: silentLogger,
			photon: PHOTON,
			nominatim: NOMINATIM,
			userAgent: 'test',
			fetch: async (input) => {
				at.push(Date.now());

				return fetch(input);
			}
		});

		const start = Date.now();
		const queries = ['aa', 'bb', 'cc', 'dd', 'ee', 'ff', 'gg'];
		const searches = Promise.all(queries.map((q) => places.search(q, NEW_YORK, { wait: true })));
		await vi.advanceTimersByTimeAsync(2_500);
		expect((await searches).map((found) => found.length)).toEqual(Array(7).fill(3));
		expect(at.map((time) => time - start)).toEqual([0, 0, 0, 0, 0, 1_000, 2_000]);
	});

	it('finds nothing for a short query, when Photon fails, or with either service turned off', async () => {
		const failing = fixtureOsmPlaces(db, async () => new Response('busy', { status: 503 }));
		expect(await failing.search('elsewhere', NEW_YORK)).toEqual([]);

		const { asked, fetch } = osmFixtures();
		expect(await fixtureOsmPlaces(db, fetch).search(' e ', NEW_YORK)).toEqual([]);

		const off = new OsmPlaces({ db, logger: silentLogger, photon: PHOTON, userAgent: 'test', fetch });
		expect(off.enabled).toBe(false);
		expect(await off.search('elsewhere', NEW_YORK)).toEqual([]);
		expect(await off.lookup(ELSEWHERE)).toBeNull();
		expect(asked).toEqual([]);
	});

	it('looks a place up in Nominatim with its tags, and keeps it 30 days', async () => {
		let now = Date.parse('2026-12-01T00:00:00Z');
		const { asked, fetch } = osmFixtures();
		const places = fixtureOsmPlaces(db, fetch, () => now);

		const place = await places.lookup(ELSEWHERE);
		expect(place).toMatchObject({
			element: ELSEWHERE,
			name: 'Elsewhere',
			address: {
				country: 'US',
				locality: 'New York',
				region: 'New York',
				street: '599 Johnson Avenue',
				postalCode: '11237'
			},
			geo: { latitude: '40.7094772', longitude: '-73.9232355' }
		});
		expect(place?.tags).toMatchObject({
			amenity: 'nightclub',
			opening_hours: 'Mo-Th, Su 17:00-26:00; Fr, Sa 17:00-28:00'
		});
		const [url] = asked;
		expect(url.origin + url.pathname).toBe(`${NOMINATIM}/lookup`);
		expect(Object.fromEntries(url.searchParams)).toMatchObject({ osm_ids: 'W279780209', extratags: '1' });

		now += 29 * 86_400_000;
		expect(await places.lookup(ELSEWHERE)).toEqual(place);
		expect(asked).toHaveLength(1);

		now += 2 * 86_400_000;
		expect(await places.lookup(ELSEWHERE)).toEqual(place);
		expect(asked).toHaveLength(2);
		expect(await db.selectFrom('osmPlace').select(['osmType', 'osmId', 'fetchedAt']).execute()).toEqual([
			{ osmType: 'way', osmId: ELSEWHERE.elementId, fetchedAt: new Date(now).toISOString() }
		]);
	});

	it('finds nothing for a place OpenStreetMap no longer has, and throws when Nominatim fails', async () => {
		const { fetch } = osmFixtures();
		expect(await fixtureOsmPlaces(db, fetch).lookup({ elementType: 'node', elementId: 1 })).toBeNull();

		const failing = fixtureOsmPlaces(db, async () => new Response('slow down', { status: 429 }));
		await expect(failing.lookup(ELSEWHERE)).rejects.toThrow('nominatim 429');
	});

	it('waits a second between Nominatim lookups, one at a time', async () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'Date'] });
		const at: number[] = [];
		const { fetch } = osmFixtures();

		const places = new OsmPlaces({
			db,
			logger: silentLogger,
			photon: PHOTON,
			nominatim: NOMINATIM,
			userAgent: 'test',
			fetch: async (input) => {
				at.push(Date.now());

				return fetch(input);
			}
		});

		const start = Date.now();
		const lookups = Promise.all([1, 2, 3].map((id) => places.lookup({ elementType: 'node', elementId: id })));
		await vi.advanceTimersByTimeAsync(2_500);
		await lookups;
		expect(at.map((time) => time - start)).toEqual([0, 1_000, 2_000]);
	});
});
