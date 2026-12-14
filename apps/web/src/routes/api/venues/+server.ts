import { json } from '@sveltejs/kit';
import { z } from 'zod';
import { osmShort, parseOsmElement } from '#lib/osm.ts';
import { UserError } from '#lib/server/core.ts';
import { clientIp, limit, requireFlag } from '#lib/server/http.ts';
import { venueOption } from '#lib/server/services/venues.ts';
import type { AddVenueResponse, VenuesResponse } from '#lib/venues.ts';
import type { RequestHandler } from './$types';

/** A venue's name and the city picked for it from the city search. */
const addBody = z.object({
	name: z.string().max(640),
	city: z.object({
		city: z.string().min(1).max(1000),
		region: z.string().max(1000).optional(),
		country: z.string().length(2),
		latE6: z.number().int().min(-90_000_000).max(90_000_000),
		lngE6: z.number().int().min(-180_000_000).max(180_000_000)
	})
});

/** An OpenStreetMap place picked from the search, by its element in any spelling. */
const pickBody = z.object({ osm: z.string().max(100) });

/** The city a search is near, as E6 coordinates. */
const near = z.object({
	lat: z.coerce.number().int().min(-90_000_000).max(90_000_000),
	lng: z.coerce.number().int().min(-180_000_000).max(180_000_000)
});

/**
 * Venues by name for the venue picker, then OpenStreetMap places near the city asked about that aren't venues yet.
 * Events are behind spacePages, so the picker is too.
 */
export const GET: RequestHandler = async (event) => {
	const { app } = event.locals;

	requireFlag(event.locals, 'spacePages');

	if (!app.limits.search.take(`venues:${clientIp(event)}`))
		return json({ venues: [], places: [] } satisfies VenuesResponse, { status: 429 });
	const q = event.url.searchParams.get('q') ?? '';
	const city = near.safeParse(Object.fromEntries(event.url.searchParams));
	const venues = await app.venues.search(q);
	const found = city.success ? await app.osmPlaces.search(q, { latE6: city.data.lat, lngE6: city.data.lng }) : [];

	// SAFETY: osmPlaces.search writes each `osm` with osmShort, which parseOsmElement reads back.
	const free = new Set((await app.venues.notVenues(found.map(({ osm }) => parseOsmElement(osm)!))).map(osmShort));

	return json({ venues, places: found.filter(({ osm }) => free.has(osm)) } satisfies VenuesResponse, {
		headers: { 'cache-control': 'private, max-age=60' }
	});
};

/** Adds a venue from an OpenStreetMap place, or by its name and city, or answers with the one already there. */
export const POST: RequestHandler = async (event) => {
	const { app, viewer, log } = event.locals;

	requireFlag(event.locals, 'spacePages');

	if (!viewer) return json({ error: 'Sign in to add a venue' } satisfies AddVenueResponse, { status: 401 });
	const raw: unknown = await event.request.json().catch(() => null);
	const pick = pickBody.safeParse(raw);
	const body = addBody.safeParse(raw);

	try {
		if (pick.success) {
			const element = parseOsmElement(pick.data.osm);

			if (!element)
				return json({ error: 'Pick the place from the search' } satisfies AddVenueResponse, { status: 400 });

			return json({ venue: venueOption(await app.venues.pick(viewer, element)) } satisfies AddVenueResponse);
		}

		if (!body.success)
			return json({ error: 'Pick the city from the search' } satisfies AddVenueResponse, { status: 400 });
		const { city } = body.data;
		const name = limit('The name', body.data.name.trim(), 64);

		if (!name) return json({ error: "Enter the venue's name" } satisfies AddVenueResponse, { status: 400 });

		const venue = await app.venues.add(viewer, {
			name,
			address: {
				country: city.country.toUpperCase(),
				locality: city.city,
				...(city.region && { region: city.region })
			},
			geo: { latitude: String(city.latE6 / 1e6), longitude: String(city.lngE6 / 1e6) },
			// The city came from the city search, so its address and coordinates are from the search's dataset.
			...(app.geocoder.dataset && { sources: { address: app.geocoder.dataset, geo: app.geocoder.dataset } })
		});

		return json({ venue: venueOption(venue) } satisfies AddVenueResponse);
	} catch (error) {
		if (!(error instanceof UserError)) throw error;
		log.info('refused to add a venue', { reason: error.message });

		return json({ error: error.message } satisfies AddVenueResponse, { status: error.status });
	}
};
