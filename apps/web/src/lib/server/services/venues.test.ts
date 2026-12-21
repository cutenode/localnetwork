import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { COLLECTION } from '#lib/nsid.ts';
import type { VenueRecord, Viewer } from '#lib/types.ts';
import { RecordValidationError, validateRecord } from '../atproto/lexicons';
import { parseSpaceUri } from '../atproto/spaces';
import { ForbiddenError } from '../core';
import { RateLimiter } from '../rate-limit';
import { createTestServices, ROOT } from '../testing/core';
import { ELSEWHERE, fixtureOsmPlaces, osmFixtures } from '../testing/osm';
import { indexVenue } from './venue-index';
import { type VenueInput, VenueService } from './venues';

const ADMIN = 'did:plc:admin';

const ADA = 'did:plc:ada';

const BERLIN: VenueRecord['address'] = { country: 'DE', locality: 'Berlin' };

const TRESOR: VenueInput = {
	name: 'Tresor',
	address: { ...BERLIN, street: 'Köpenicker Str. 70' },
	geo: { latitude: '52.510', longitude: '13.420' },
	fsq: { fsq_place_id: '4adcdaeef964a520f35b21e3' }
};

describe('VenueService', () => {
	let t: Awaited<ReturnType<typeof createTestServices>>;
	let ada: Viewer;

	beforeEach(async () => {
		t = await createTestServices({ admins: [ADMIN], flagOverrides: { spacePages: true } });
		ada = await t.viewer(ADA);
	});
	afterEach(async () => {
		await t.audit.idle();
		await t.db.destroy();
	});

	const listing = (space: string) =>
		t.net.records.get(`${ROOT}|${COLLECTION.listing}|${parseSpaceUri(space)!.skey}`)?.value;

	it('adds a venue the root writes into a venue space with nobody in it, open by default', async () => {
		const venue = await t.venues.add(ada, { ...TRESOR, name: '  Tresor ' });

		expect(venue).toMatchObject({
			skey: parseSpaceUri(venue.space)!.skey,
			name: 'Tresor',
			address: TRESOR.address,
			geo: TRESOR.geo,
			fsqPlaceId: TRESOR.fsq!.fsq_place_id,
			approval: 'open'
		});
		expect(parseSpaceUri(venue.space)).toMatchObject({ authority: ROOT, type: 'computer.localnetwork.space.venue' });

		const stored = t.net.spaceRecords.get(`${venue.space}|${ROOT}|${COLLECTION.venue}|self`);
		expect(() => validateRecord(COLLECTION.venue, stored!.value)).not.toThrow();
		// Adding it doesn't make Ada its owner: that takes a confirmed claim.
		expect(await t.db.selectFrom('spacePerson').selectAll().where('spaceUri', '=', venue.space).execute()).toEqual([]);
		expect(t.net.spaces.get(venue.space)?.members.has(ADA)).toBeFalsy();
		expect(await t.venues.bySkey(venue.skey)).toEqual(venue);
		expect(await t.venues.byPlaceId(TRESOR.fsq!.fsq_place_id)).toEqual(venue);
		expect(await t.venues.bySkey('3berghain')).toBeNull();

		await t.audit.idle();
		const entry = await t.db.selectFrom('auditEntry').selectAll().where('subject', '=', venue.space).executeTakeFirst();
		expect(entry).toMatchObject({ actorDid: ADA, action: 'space.create', summary: 'Added Tresor' });
	});

	it('returns the venue that already has the place instead of adding it again', async () => {
		const first = await t.venues.add(ada, TRESOR);
		const again = await t.venues.add(await t.viewer(ADMIN), { ...TRESOR, name: 'Tresor Berlin' });

		expect(again).toEqual(first);
		expect(await t.db.selectFrom('venue').select('name').execute()).toEqual([{ name: 'Tresor' }]);
	});

	it('refuses an empty name, and anything the venue lexicon refuses', async () => {
		await expect(t.venues.add(ada, { name: '  ', address: BERLIN })).rejects.toThrow("Enter the venue's name");
		await expect(t.venues.add(ada, { name: 'x'.repeat(65), address: BERLIN })).rejects.toBeInstanceOf(
			RecordValidationError
		);
		expect(await t.db.selectFrom('venue').selectAll().execute()).toEqual([]);
	});

	it('lists every venue from the start with only its public place details, until staff unlist it', async () => {
		const venue = await t.venues.add(ada, TRESOR);

		const record = listing(venue.space)!;
		expect(record).toMatchObject({
			$type: COLLECTION.listing,
			kind: 'venue',
			name: 'Tresor',
			fields: {
				address: TRESOR.address,
				geo: TRESOR.geo,
				externalIds: [{ scheme: 'fsq', id: TRESOR.fsq!.fsq_place_id }]
			},
			people: []
		});
		expect(() => validateRecord(COLLECTION.listing, record)).not.toThrow();
		expect(JSON.stringify(record)).not.toMatch(/approval|slug/);

		await t.sharedSpaces.setListed(await t.viewer(ADMIN), venue.space, false);
		expect(listing(venue.space)).toBeUndefined();
	});

	it("lists the capacity, access notes, hours and OpenStreetMap and Foursquare ids the venue's record has", async () => {
		const venue = await t.venues.add(ada, { ...TRESOR, osm: { elementType: 'way', elementId: 42 } });
		const stored = t.net.spaceRecords.get(`${venue.space}|${ROOT}|${COLLECTION.venue}|self`)!.value;

		const details = {
			capacity: 1000,
			accessibility: 'Step-free entry on the side street',
			hours: 'Fri-Sat 23:00-late'
		};

		const record = validateRecord(COLLECTION.venue, { ...stored, ...details });

		await indexVenue(t.db, venue.space, record);
		await t.listings.refresh(venue.space);

		expect(listing(venue.space)).toMatchObject({
			fields: {
				...details,
				externalIds: [
					{ scheme: 'osm', id: 'way/42', uri: 'https://www.openstreetmap.org/way/42' },
					{ scheme: 'fsq', id: TRESOR.fsq!.fsq_place_id }
				]
			}
		});
		// A venue with neither id lists none.
		const typed = await t.venues.add(ada, { name: 'Golden Gate', address: BERLIN });
		expect(listing(typed.space)?.fields).not.toHaveProperty('externalIds');
	});

	it('refuses a capacity under one and access notes or hours past their length', () => {
		const stored = {
			name: 'Tresor',
			address: BERLIN,
			createdAt: '2026-01-01T00:00:00Z',
			updatedAt: '2026-01-01T00:00:00Z'
		};

		expect(() => validateRecord(COLLECTION.venue, { ...stored, capacity: 1, hours: 'x'.repeat(500) })).not.toThrow();
		expect(() => validateRecord(COLLECTION.venue, { ...stored, capacity: 0 })).toThrow(RecordValidationError);
		expect(() => validateRecord(COLLECTION.venue, { ...stored, hours: 'x'.repeat(501) })).toThrow(
			RecordValidationError
		);
		expect(() => validateRecord(COLLECTION.venue, { ...stored, accessibility: 'x'.repeat(1001) })).toThrow(
			RecordValidationError
		);
	});

	it('gives back the venue with the same name in the same city and country, typed any way', async () => {
		const first = await t.venues.add(ada, { name: 'Golden  Gate', address: BERLIN });
		const names = () => t.db.selectFrom('venue').select(['name', 'locality', 'country']).execute();

		expect(await t.venues.add(ada, { name: ' golden gate', address: BERLIN })).toEqual(first);
		// Found by name, it's still the venue for a Foursquare place no venue has yet.
		expect(await t.venues.add(ada, { name: 'Golden Gate', address: BERLIN, fsq: { fsq_place_id: 'gate' } })).toEqual(
			first
		);
		expect(await names()).toHaveLength(1);

		// Names repeat: another city, another country or no city at all is another venue.
		await t.venues.add(ada, { name: 'Golden Gate', address: { country: 'DE', locality: 'Hamburg' } });
		await t.venues.add(ada, { name: 'Golden Gate', address: { country: 'AT', locality: 'Berlin' } });
		await t.venues.add(ada, { name: 'Golden Gate', address: { country: 'DE' } });
		expect(await names()).toHaveLength(4);
	});

	it('adds a venue with the same name in the same city when the two are different Foursquare places', async () => {
		const first = await t.venues.add(ada, TRESOR);
		const other = await t.venues.add(ada, { ...TRESOR, fsq: { fsq_place_id: 'another-tresor' } });

		expect(other.space).not.toBe(first.space);
		expect(other).toMatchObject({ name: 'Tresor', fsqPlaceId: 'another-tresor' });
		// Without a place to go by, the name finds one of them.
		expect([first.space, other.space]).toContain(
			(await t.venues.add(ada, { name: 'Tresor', address: TRESOR.address })).space
		);
	});

	it('stores the dataset each field came from, and lists it with the public place details', async () => {
		const venue = await t.venues.add(ada, { ...TRESOR, sources: { name: 'osm', address: 'osm', geo: 'fsq' } });

		expect(venue.sources).toEqual({ name: 'osm', address: 'osm', geo: 'fsq' });
		expect(listing(venue.space)).toMatchObject({ fields: { sources: { name: 'osm', address: 'osm', geo: 'fsq' } } });
		// Added by hand, no field has a dataset to credit.
		expect((await t.venues.add(ada, { name: 'Golden Gate', address: BERLIN })).sources).toEqual({});
	});

	it('takes the source off each field edited by hand, and keeps it on the rest', async () => {
		const staff = await t.viewer(ADMIN);
		const venue = await t.venues.add(ada, { ...TRESOR, sources: { name: 'osm', address: 'osm', geo: 'osm' } });

		// The same name, and the same address in another order, change nothing.
		await t.venues.edit(staff, venue.space, { name: ' Tresor ', address: { street: 'Köpenicker Str. 70', ...BERLIN } });
		expect((await t.venues.bySpace(venue.space))?.sources).toEqual({ name: 'osm', address: 'osm', geo: 'osm' });

		await t.venues.edit(staff, venue.space, { name: 'Tresor', address: { ...BERLIN, street: 'Köpenicker Straße 70' } });
		const edited = await t.venues.bySpace(venue.space);
		expect(edited).toMatchObject({ name: 'Tresor', address: { ...BERLIN, street: 'Köpenicker Straße 70' } });
		expect(edited?.sources).toEqual({ name: 'osm', geo: 'osm' });
		expect(listing(venue.space)).toMatchObject({ fields: { sources: { name: 'osm', geo: 'osm' } } });

		await t.venues.edit(staff, venue.space, { name: 'Tresor Berlin', address: edited!.address });
		expect((await t.venues.bySpace(venue.space))?.sources).toEqual({ geo: 'osm' });

		await t.audit.idle();
		const entries = await t.db.selectFrom('auditEntry').select('summary').where('subject', '=', venue.space).execute();
		expect(entries.map(({ summary }) => summary)).toContain("Edited Tresor Berlin's name and address");
	});

	it('sets the card colors and leaves them to the name again, keeping the rest of the venue', async () => {
		const staff = await t.viewer(ADMIN);
		const venue = await t.venues.add(ada, TRESOR);
		const own = { background: '#14213d', accent: '#fca311' };

		await t.venues.setCardColors(staff, venue.space, own);
		expect(await t.venues.bySpace(venue.space)).toEqual({ ...venue, cardColors: own, cid: expect.any(String) });

		await t.venues.setCardColors(staff, venue.space, undefined);
		const stored = t.net.spaceRecords.get(`${venue.space}|${ROOT}|${COLLECTION.venue}|self`)?.value;
		expect(stored).not.toHaveProperty('cardColors');
		expect(await t.venues.bySpace(venue.space)).toEqual({ ...venue, cid: expect.any(String) });
		await expect(t.venues.setCardColors(ada, venue.space, own)).rejects.toBeInstanceOf(ForbiddenError);
	});

	it('leaves sources off once every sourced field is edited, and refuses an empty name or someone without page.edit', async () => {
		const staff = await t.viewer(ADMIN);
		const venue = await t.venues.add(ada, { name: 'Golden Gate', address: BERLIN, sources: { address: 'osm' } });

		await t.venues.edit(staff, venue.space, {
			name: 'Golden Gate',
			address: { ...BERLIN, street: 'Holzmarktstr. 25' }
		});
		const stored = t.net.spaceRecords.get(`${venue.space}|${ROOT}|${COLLECTION.venue}|self`)?.value;
		expect(stored).not.toHaveProperty('sources');

		await expect(t.venues.edit(staff, venue.space, { name: '  ', address: BERLIN })).rejects.toThrow(
			"Enter the venue's name"
		);
		await expect(t.venues.edit(ada, venue.space, { name: 'Mine', address: BERLIN })).rejects.toBeInstanceOf(
			ForbiddenError
		);
		expect((await t.venues.bySpace(venue.space))?.name).toBe('Golden Gate');
	});

	it('lists nothing for a venue space without a venue record', async () => {
		const space = await t.sharedSpaces.create(ada, 'venue', { joins: false, listed: true });

		expect(await t.sharedSpaces.get(space)).toMatchObject({ listed: true });
		expect(listing(space)).toBeUndefined();
	});

	it('limits how many venues one account adds at a time', async () => {
		// The limit refills as time passes, so its clock stands still here: 30 adds on a busy machine took over 2 seconds,
		// long enough to refill one more.
		const venues = new VenueService(t.core, t.sharedSpaces, new RateLimiter(30, 30 / 60, () => 0), osmPlaces());

		for (let i = 0; i < 30; i++) await venues.add(ada, { name: `Club ${i}`, address: BERLIN });

		await expect(venues.add(ada, { name: 'One more', address: BERLIN })).rejects.toMatchObject({ status: 429 });
		await expect(venues.pick(ada, ELSEWHERE)).rejects.toMatchObject({ status: 429 });
	});

	describe('picking an OpenStreetMap place', () => {
		let asked: URL[];
		let venues: VenueService;

		beforeEach(() => {
			const fixtures = osmFixtures();
			asked = fixtures.asked;
			venues = new VenueService(
				t.core,
				t.sharedSpaces,
				new RateLimiter(30, 30 / 60),
				fixtureOsmPlaces(t.db, fixtures.fetch)
			);
		});

		it('stores its OSM element, name, address and coordinates from OSM, in a venue space with nobody in it', async () => {
			const venue = await venues.pick(ada, ELSEWHERE);

			expect(venue).toMatchObject({
				name: 'Elsewhere',
				address: { country: 'US', locality: 'New York', street: '599 Johnson Avenue', postalCode: '11237' },
				geo: { latitude: '40.7094772', longitude: '-73.9232355' },
				osm: ELSEWHERE,
				sources: { name: 'osm', address: 'osm', geo: 'osm' }
			});
			const stored = t.net.spaceRecords.get(`${venue.space}|${ROOT}|${COLLECTION.venue}|self`);
			expect(() => validateRecord(COLLECTION.venue, stored!.value)).not.toThrow();
			expect(stored?.value).toMatchObject({ osm: ELSEWHERE });
			// A pick makes the root's venue record and nothing else: owning it, and a group, take a confirmed claim.
			expect(await t.db.selectFrom('spacePerson').selectAll().where('spaceUri', '=', venue.space).execute()).toEqual(
				[]
			);
			expect(t.net.spaces.get(venue.space)?.members.has(ADA)).toBeFalsy();
		});

		it('returns the venue that has the place without asking Nominatim again', async () => {
			const first = await venues.pick(ada, ELSEWHERE);

			expect(await venues.pick(await t.viewer(ADMIN), { ...ELSEWHERE })).toEqual(first);
			expect(await venues.byOsm(ELSEWHERE)).toEqual(first);
			expect(asked).toHaveLength(1);

			// Nor with Nominatim unreachable.
			const offline = new VenueService(t.core, t.sharedSpaces, new RateLimiter(30, 30 / 60), {
				lookup: () => Promise.reject(new Error('offline'))
			});

			expect(await offline.pick(ada, ELSEWHERE)).toEqual(first);
			expect(await t.db.selectFrom('venue').select('name').execute()).toEqual([{ name: 'Elsewhere' }]);
		});

		it('gives back a venue of the same name in the same city with no place yet, but never one with another', async () => {
			const typed = await venues.add(ada, { name: 'Elsewhere', address: { country: 'US', locality: 'New York' } });

			expect(await venues.pick(ada, ELSEWHERE)).toEqual(typed);

			const other = await venues.add(ada, {
				name: 'Elsewhere',
				address: { country: 'US', locality: 'Boston' },
				osm: { elementType: 'node', elementId: 7 }
			});

			const sameName = await venues.add(ada, {
				name: 'Elsewhere',
				address: { country: 'US', locality: 'Boston' },
				osm: { elementType: 'node', elementId: 8 }
			});

			expect(sameName.space).not.toBe(other.space);
			expect(sameName.osm).toEqual({ elementType: 'node', elementId: 8 });
		});

		it('leaves out the places that are venues already', async () => {
			await venues.pick(ada, ELSEWHERE);
			const other = { elementType: 'node', elementId: 11_102_351_594 } as const;

			expect(await venues.notVenues([ELSEWHERE, other])).toEqual([other]);
			expect(await venues.notVenues([])).toEqual([]);
		});

		it("says when OpenStreetMap doesn't have the place, or can't be reached", async () => {
			await expect(venues.pick(ada, { elementType: 'node', elementId: 1 })).rejects.toMatchObject({
				status: 404,
				message: "That place isn't on OpenStreetMap anymore"
			});

			const down = new VenueService(t.core, t.sharedSpaces, new RateLimiter(30, 30 / 60), {
				lookup: () => Promise.reject(new Error('nominatim 503'))
			});

			await expect(down.pick(ada, ELSEWHERE)).rejects.toMatchObject({ status: 503 });
			expect(await t.db.selectFrom('venue').selectAll().execute()).toEqual([]);
		});
	});

	it('reads the card colors a venue record picks', async () => {
		const venue = await t.venues.add(ada, TRESOR);
		const own = { background: '#14213d', accent: '#fca311' };
		const stored = t.net.spaceRecords.get(`${venue.space}|${ROOT}|${COLLECTION.venue}|self`)!.value;

		await indexVenue(t.db, venue.space, { ...stored, cardColors: own });
		expect((await t.venues.bySpace(venue.space))?.cardColors).toEqual(own);
	});
});

/** A place search that's turned off, for tests that never pick a place. */
const osmPlaces = () => ({ lookup: async () => null });
