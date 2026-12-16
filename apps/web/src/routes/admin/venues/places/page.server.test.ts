import { afterEach, beforeEach, expect, it } from 'vitest';
import { RateLimiter } from '#lib/server/rate-limit.ts';
import { VenuePlaceSuggestions } from '#lib/server/services/venue-place-suggestions.ts';
import { VenueService } from '#lib/server/services/venues.ts';
import { createTestServices } from '#lib/server/testing/core.ts';
import { ELSEWHERE, fixtureOsmPlaces, osmFixtures } from '#lib/server/testing/osm.ts';
import { callRoute, loadRoute } from '#lib/testing/route-event.ts';
import type { PageServerData } from './$types';
import { actions, load } from './+page.server.ts';

const ADMIN = 'did:plc:admin';

const MOD = 'did:plc:mod';

const ADA = 'did:plc:ada';

const URL = '/admin/venues/places';

let t: Awaited<ReturnType<typeof createTestServices>>;

let app: Awaited<ReturnType<typeof createTestServices>>;

let space: string;

beforeEach(async () => {
	t = await createTestServices({ admins: [ADMIN] });
	const admin = await t.viewer(ADMIN);
	await t.staff.grant(admin, MOD, 'moderator');

	const places = fixtureOsmPlaces(t.db, osmFixtures().fetch);
	const venues = new VenueService(t.core, t.sharedSpaces, new RateLimiter(30, 30 / 60), places);
	app = { ...t, venues, venuePlaces: new VenuePlaceSuggestions(t.core, venues, places) };

	({ space } = await venues.add(admin, {
		name: 'Elsewhere',
		address: { country: 'US', locality: 'New York' },
		geo: { latitude: '40.7094772', longitude: '-73.9232355' }
	}));
});

afterEach(async () => {
	await t.audit.idle();
	await t.db.destroy();
});

const osmOf = async () =>
	(await app.venuePlaces.list(await t.viewer(ADMIN))).flatMap(({ places }) => places.map(({ osm }) => osm));

it('lets a moderator find places, then confirm one and dismiss another', async () => {
	const viewer = await t.viewer(MOD);

	expect(await callRoute(actions.find, { app, viewer, url: `${URL}?/find` })).toEqual({
		success: 'Searching for 1 venue. Reload in a minute.'
	});
	// The search runs on after the answer, and another can't start until it's done.
	await expect
		.poll(() => callRoute(actions.find, { app, viewer, url: `${URL}?/find` }))
		.toEqual({ success: 'Every venue with a location has a place or suggestions' });

	const data = await loadRoute<PageServerData>(load, { app, viewer, url: URL });
	expect(data.venues.map(({ name, places }) => [name, places.length])).toEqual([['Elsewhere', 3]]);

	expect(
		await callRoute(actions.dismiss, { app, viewer, url: `${URL}?/dismiss`, form: { space, osm: 'N12003166105' } })
	).toEqual({ success: 'Dismissed' });
	expect(await osmOf()).toEqual(['W279780209', 'N11102351594']);

	expect(
		await callRoute(actions.confirm, { app, viewer, url: `${URL}?/confirm`, form: { space, osm: 'W279780209' } })
	).toEqual({ success: 'Place set' });
	expect(await osmOf()).toEqual([]);
	expect(await app.venues.byOsm(ELSEWHERE)).toMatchObject({ space });
});

it("says why a place can't be confirmed or dismissed", async () => {
	const viewer = await t.viewer(MOD);

	expect(
		await callRoute(actions.confirm, { app, viewer, url: `${URL}?/confirm`, form: { space, osm: 'nowhere' } })
	).toMatchObject({ status: 400, data: { error: 'Pick a place' } });
	expect(
		await callRoute(actions.dismiss, { app, viewer, url: `${URL}?/dismiss`, form: { space, osm: 'W279780209' } })
	).toMatchObject({ status: 404, data: { error: 'That suggestion is gone' } });
});

it('leaves venue places to staff', async () => {
	const viewer = await t.viewer(ADA);

	await expect(loadRoute<PageServerData>(load, { app, viewer, url: URL })).rejects.toMatchObject({ status: 403 });

	for (const action of [actions.find, actions.confirm, actions.dismiss])
		await expect(
			callRoute(action, { app, viewer, url: URL, form: { space, osm: 'W279780209' } })
		).rejects.toMatchObject({ status: 403 });
	expect(await t.db.selectFrom('venuePlaceSuggestion').selectAll().execute()).toEqual([]);
});
