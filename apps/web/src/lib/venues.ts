import type { VenueSources } from './types.ts';

/**
 * A venue as the venue picker offers it. `space` is what a form sends for it, `skey` what its page goes by, and its
 * city tells it apart from others of the same name.
 */
export type VenueOption = { space: string; skey: string; name: string; locality?: string; country: string };

/** A venue someone is in, and their role there (owner or booker). */
export type VenueRole = { name: string; locality: string | null; role: string };

/**
 * An OpenStreetMap place the venue picker offers, by its element in short form (`N123`). Picking one makes it a venue,
 * filled from OSM.
 */
export type OsmPlaceOption = { osm: string; name: string; street?: string; locality?: string; country: string };

/** A venue with no OpenStreetMap place yet, and the places staff's search found that may be it. */
export type VenuePlaces = { space: string; name: string; locality?: string; country: string; places: OsmPlaceOption[] };

/**
 * The body `/api/venues` answers a search with: Local Network's venues, then OpenStreetMap places near the city asked
 * about that aren't venues yet.
 */
export type VenuesResponse = { venues: VenueOption[]; places: OsmPlaceOption[] };

/** The body `/api/venues` answers an add with: the venue added, or the one that was already there. */
export type AddVenueResponse = { venue: VenueOption } | { error: string };

/** The datasets a venue's fields can come from, in the order a page credits them. */
export const VENUE_DATASETS = ['osm', 'fsq', 'geonames'] as const;

export type VenueDataset = (typeof VENUE_DATASETS)[number];

/**
 * How each dataset asks to be credited: OpenStreetMap under the ODbL, whose copyright page carries the license, Foursquare
 * OS Places under Apache 2.0, and GeoNames through Open-Meteo's city search, both of which ask for credit under CC BY 4.0
 * (open-meteo.com/en/terms).
 */
export const DATASET_CREDITS = {
	osm: { before: '© ', name: 'OpenStreetMap contributors', href: 'https://www.openstreetmap.org/copyright' },
	fsq: {
		before: '',
		name: 'Foursquare OS Places',
		href: 'https://docs.foursquare.com/data-products/docs/access-fsq-os-places',
		license: { name: 'Apache 2.0', href: 'https://www.apache.org/licenses/LICENSE-2.0' }
	},
	geonames: {
		before: '',
		name: 'GeoNames',
		href: 'https://www.geonames.org/',
		via: { name: 'Open-Meteo', href: 'https://open-meteo.com/' },
		license: { name: 'CC BY 4.0', href: 'https://creativecommons.org/licenses/by/4.0/' }
	}
} satisfies Record<
	VenueDataset,
	{
		before: string;
		name: string;
		href: string;
		via?: { name: string; href: string };
		license?: { name: string; href: string };
	}
>;

/**
 * The datasets to credit for a venue's shown fields, once each, in VENUE_DATASETS order. A source this app doesn't know
 * credits nothing.
 */
export const venueCredits = (sources: VenueSources): VenueDataset[] =>
	VENUE_DATASETS.filter((dataset) => [sources.name, sources.address, sources.geo].includes(dataset));

/** A venue's name and address as its settings form names and limits them. A blank optional one is left out. */
export const VENUE_PLACE_FIELDS = [
	{ name: 'venueName', label: 'Name', max: 64, required: true },
	{ name: 'street', label: 'Street address', max: 200, required: false },
	{ name: 'locality', label: 'City', max: 200, required: false },
	{ name: 'region', label: 'Region', max: 200, required: false },
	{ name: 'postalCode', label: 'Postal code', max: 32, required: false },
	{ name: 'country', label: 'Country code', max: 10, required: true }
] as const;

export type VenuePlaceField = (typeof VENUE_PLACE_FIELDS)[number]['name'];

/** A venue's address as its page and card write it: its street, then city, region and country, as much as is known. */
export const addressLabel = (address: { street?: string; locality?: string; region?: string; country?: string }) =>
	[address.street, address.locality, address.region, address.country].filter(Boolean).join(', ');
