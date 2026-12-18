import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { COLLECTION } from '#lib/nsid.ts';
import { parseOsmElement } from '#lib/osm.ts';
import type { Viewer } from '#lib/types.ts';
import { ForbiddenError, NotFoundError } from '../core';
import { RateLimiter } from '../rate-limit';
import { createTestServices, ROOT } from '../testing/core';
import { ELSEWHERE, fixtureOsmPlaces, osmFixtures } from '../testing/osm';
import { VenuePlaceSuggestions } from './venue-place-suggestions';
import { VenueService } from './venues';

const ADMIN = 'did:plc:admin';

const ADA = 'did:plc:ada';

/** Where the Photon fixture's three places called Elsewhere are, in its order. */
const BROOKLYN = 'W279780209';

const CHARLOTTE = 'N11102351594';

const MOSCOW = 'N12003166105';

const NEW_YORK = { country: 'US', locality: 'New York' };

const NEAR_ELSEWHERE = { latitude: '40.7094772', longitude: '-73.9232355' };

describe('VenuePlaceSuggestions', () => {
	let t: Awaited<ReturnType<typeof createTestServices>>;
	let admin: Viewer;
	let asked: URL[];
	let venues: VenueService;
	let suggestions: VenuePlaceSuggestions;

	beforeEach(async () => {
		t = await createTestServices({ admins: [ADMIN] });
		admin = await t.viewer(ADMIN);
		const fixtures = osmFixtures();
		asked = fixtures.asked;
		const places = fixtureOsmPlaces(t.db, fixtures.fetch);
		venues = new VenueService(t.core, t.sharedSpaces, new RateLimiter(30, 30 / 60), places);
		suggestions = new VenuePlaceSuggestions(t.core, venues, places);
	});
	afterEach(async () => {
		await t.audit.idle();
		await t.db.destroy();
	});

	const stored = (space: string) => t.net.spaceRecords.get(`${space}|${ROOT}|${COLLECTION.venue}|self`)?.value;
	const find = async () => (await suggestions.find(admin)).done;

	const suggested = async () =>
		(await suggestions.list(admin)).map(({ name, places }) => [name, places.map(({ osm }) => osm)]);

	it('suggests the places a venue with none may be, and writes nothing on the venue', async () => {
		const venue = await venues.add(admin, { name: 'Elsewhere', address: NEW_YORK, geo: NEAR_ELSEWHERE });
		// Charlotte's Elsewhere is a venue already, so it isn't suggested.
		await venues.add(admin, {
			name: 'Elsewhere',
			address: { country: 'US', locality: 'Charlotte' },
			geo: NEAR_ELSEWHERE,
			osm: { elementType: 'node', elementId: 11_102_351_594 }
		});
		// No coordinates, so nothing to search near.
		await venues.add(admin, { name: 'Tresor', address: { country: 'DE', locality: 'Berlin' } });
		const before = stored(venue.space);
		const spaces = t.net.spaces.size;

		const { venues: searching, done } = await suggestions.find(admin);

		expect(searching).toBe(1);
		expect(await done).toBe(2);
		expect(await suggestions.list(admin)).toEqual([
			{
				space: venue.space,
				name: 'Elsewhere',
				locality: 'New York',
				country: 'US',
				places: [
					{ osm: BROOKLYN, name: 'Elsewhere', street: '599 Johnson Avenue', locality: 'Brooklyn', country: 'US' },
					{ osm: MOSCOW, name: 'Elsewhere', street: 'Садовая-Каретная улица', locality: 'Москва', country: 'RU' }
				]
			}
		]);
		expect(
			asked.map((url) => [url.searchParams.get('q'), url.searchParams.get('lat'), url.searchParams.get('lon')])
		).toEqual([['Elsewhere', '40.71', '-73.92']]);
		expect(stored(venue.space)).toEqual(before);
		expect(t.net.spaces.size).toBe(spaces);
	});

	it('adds nothing twice, and keeps a dismissed place dismissed', async () => {
		await venues.add(admin, { name: 'Elsewhere', address: NEW_YORK, geo: NEAR_ELSEWHERE });
		await find();

		// A venue with suggestions open isn't searched again.
		const again = await suggestions.find(admin);
		expect([again.venues, await again.done]).toEqual([0, 0]);
		const [{ space }] = await suggestions.list(admin);

		for (const osm of [BROOKLYN, CHARLOTTE, MOSCOW]) await suggestions.dismiss(admin, space, parseOsmElement(osm)!);

		// With all of them dismissed it's searched again, and suggests none of them again.
		const dismissed = await suggestions.find(admin);
		expect([dismissed.venues, await dismissed.done]).toEqual([1, 0]);
		expect(await suggested()).toEqual([]);
		expect(await t.db.selectFrom('venuePlaceSuggestion').select('status').execute()).toEqual([
			{ status: 'dismissed' },
			{ status: 'dismissed' },
			{ status: 'dismissed' }
		]);
	});

	it("gives the venue the place staff confirm, from OSM, and drops the place's other suggestions", async () => {
		const venue = await venues.add(admin, { name: 'Elsewhere', address: NEW_YORK, geo: NEAR_ELSEWHERE });
		await venues.add(admin, {
			name: 'Elsewhere Rooftop',
			address: { country: 'US', locality: 'Brooklyn' },
			geo: NEAR_ELSEWHERE
		});
		await find();
		const spaces = t.net.spaces.size;

		await suggestions.confirm(admin, venue.space, ELSEWHERE);

		expect(await venues.byOsm(ELSEWHERE)).toMatchObject({
			space: venue.space,
			name: 'Elsewhere',
			address: { country: 'US', locality: 'New York', street: '599 Johnson Avenue', postalCode: '11237' },
			geo: { latitude: '40.7094772', longitude: '-73.9232355' },
			osm: ELSEWHERE,
			sources: { name: 'osm', address: 'osm', geo: 'osm' }
		});
		expect(stored(venue.space)).toMatchObject({ osm: ELSEWHERE });
		expect(await suggested()).toEqual([['Elsewhere Rooftop', [CHARLOTTE, MOSCOW]]]);
		expect(t.net.spaces.size).toBe(spaces);

		await t.audit.idle();

		const entry = await t.db
			.selectFrom('auditEntry')
			.selectAll()
			.where('subject', '=', venue.space)
			.where('action', '=', 'page.update')
			.executeTakeFirst();

		expect(entry).toMatchObject({ actorDid: ADMIN, summary: "Set Elsewhere's OpenStreetMap place" });
	});

	it('refuses a place another venue has, and a suggestion that is gone', async () => {
		const venue = await venues.add(admin, { name: 'Elsewhere', address: NEW_YORK, geo: NEAR_ELSEWHERE });
		await find();
		await venues.add(admin, {
			name: 'Elsewhere Bar',
			address: { country: 'US', locality: 'Brooklyn' },
			osm: ELSEWHERE
		});

		await expect(suggestions.confirm(admin, venue.space, ELSEWHERE)).rejects.toMatchObject({
			status: 409,
			message: 'Elsewhere Bar has that place already'
		});
		expect(stored(venue.space)).not.toHaveProperty('osm');

		const gone = { elementType: 'node', elementId: 1 } as const;
		await expect(suggestions.confirm(admin, venue.space, gone)).rejects.toBeInstanceOf(NotFoundError);
		await expect(suggestions.dismiss(admin, venue.space, gone)).rejects.toThrow('That suggestion is gone');
	});

	it('keeps a place OSM gives no street or city for, and a venue with no city', async () => {
		const venue = await venues.add(admin, { name: 'Somewhere', address: { country: 'DE' }, geo: NEAR_ELSEWHERE });

		const bare = new VenuePlaceSuggestions(t.core, venues, {
			search: async () => [{ osm: 'N1', name: 'Somewhere', country: 'DE' }]
		});

		expect(await (await bare.find(admin)).done).toBe(1);
		expect(await bare.list(admin)).toEqual([
			{
				space: venue.space,
				name: 'Somewhere',
				country: 'DE',
				places: [{ osm: 'N1', name: 'Somewhere', country: 'DE' }]
			}
		]);
	});

	it('is for staff only', async () => {
		const ada = await t.viewer(ADA);

		await expect(suggestions.find(ada)).rejects.toBeInstanceOf(ForbiddenError);
		await expect(suggestions.list(ada)).rejects.toBeInstanceOf(ForbiddenError);
		await expect(suggestions.confirm(ada, 'at://x', ELSEWHERE)).rejects.toBeInstanceOf(ForbiddenError);
		await expect(suggestions.dismiss(ada, 'at://x', ELSEWHERE)).rejects.toBeInstanceOf(ForbiddenError);
	});

	it('runs one search at a time, and lets another start after one fails', async () => {
		await venues.add(admin, { name: 'Elsewhere', address: NEW_YORK, geo: NEAR_ELSEWHERE });

		let answer!: () => void;
		const answered = new Promise<void>((resolve) => (answer = resolve));

		const failing = new VenuePlaceSuggestions(
			t.core,
			{ notVenues: () => Promise.reject(new Error('db gone')), setPlace: async () => {} },
			{ search: () => answered.then(() => []) }
		);

		const first = await failing.find(admin);
		await expect(failing.find(admin)).rejects.toMatchObject({
			status: 409,
			message: 'Still searching. Reload in a minute.'
		});
		answer();
		await expect(first.done).rejects.toThrow('db gone');
		await expect((await failing.find(admin)).done).rejects.toThrow('db gone');
	});
});
