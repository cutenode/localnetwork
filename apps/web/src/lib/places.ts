import type { Address, RecordLocation } from './types.ts';

/**
 * The address a profile, a promoter's city, a show's details or a calendar event names a place by. Here, not in nsid.ts,
 * since format.ts reads it on every page and nsid.ts would bring every collection's NSID into the first chunk.
 */
export const ADDRESS = 'community.lexicon.location.address';

/** The address `location` is, or undefined when it's another kind of location (another app's), or none. */
export const addressOf = (location: RecordLocation | undefined): Address | undefined =>
	// SAFETY: records are checked against their lexicons before they're read, so a location typed ADDRESS is an address.
	location?.$type === ADDRESS ? (location as Address) : undefined;

/** A record's place as the place picker's fields (PlacePicker), each empty when it isn't an address or has none. */
export function placeValues(location: RecordLocation | undefined) {
	const { locality = '', region = '', country = '' } = addressOf(location) ?? {};

	return { city: locality, region, country };
}

export type Place = {
	label: string;
	city: string;
	region?: string;
	country: string;
	latE6: number;
	lngE6: number;
};

const countries = new Intl.DisplayNames(['en'], { type: 'region' });

/** A country's name from its two-letter code, or the code as it is when it names none. */
function countryName(code: string): string {
	try {
		return countries.of(code.toUpperCase()) ?? code;
	} catch {
		return code;
	}
}

/** Countries where a city is named with its state or province, as in "Portland, Oregon". */
const NAMED_WITH_REGION = new Set(['US', 'CA', 'AU']);

/**
 * The region, when it says something on a place's line: in a country that names cities with it, and not repeating the
 * city, as "Shanghai Municipality" and "State of Berlin" do.
 */
function regionOnLine(city: string, region = '', country: string): string {
	if (!NAMED_WITH_REGION.has(country.toUpperCase())) return '';

	return city && region.toLowerCase().includes(city.toLowerCase()) ? '' : region;
}

/** A picked place on one line: "Shanghai, China", "Brooklyn, New York, United States". */
export const placeLine = (place: { city: string; region?: string; country: string }) =>
	[place.city, regionOnLine(place.city, place.region, place.country), place.country && countryName(place.country)]
		.filter(Boolean)
		.join(', ');

/** What a place suggestion shows, and what tells two apart, as the city search's options list them. */
export const placeText = (place: Place) => place.label;

export const placeKey = (place: Place) => place.label + place.latE6;

/** The body `/api/places` answers with. */
export type PlacesResponse = { places: Place[] };

/** City search through `/api/places`. An error response, like the rate limit's 429, finds nothing. */
export async function searchPlaces(query: string): Promise<Place[]> {
	const response = await fetch(`/api/places?q=${encodeURIComponent(query)}`);

	if (!response.ok) return [];

	// SAFETY: /api/places is this app's own endpoint (src/routes/api/places/+server.ts), and every body it sends `satisfies PlacesResponse`.
	return ((await response.json()) as PlacesResponse).places;
}
