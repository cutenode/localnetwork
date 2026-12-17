// Places as records name them: an open union whose first member is a community.lexicon.location.address, as sets,
// profiles, act and party basics, and promoter cities write one.
import { byteLength } from './checks';
import { isObject, isString, text } from './records';

export const ADDRESS = 'community.lexicon.location.address';

/** A community.lexicon.location.address, as address() lets one through. */
export type Address = {
	$type: typeof ADDRESS;
	country: string;
	locality?: string;
	region?: string;
	street?: string;
	postalCode?: string;
	name?: string;
};

/**
 * `place` when it's an address the directory's views can show as written: every field it has a string, a country of 2
 * to 10 bytes, and a locality of at most 1000.
 */
export function address(place: Json | undefined): Address | undefined {
	if (!isObject(place) || place.$type !== ADDRESS) return undefined;
	const country = text(place.country, 10);

	if (country === undefined || byteLength(country) < 2) return undefined;

	if (place.locality !== undefined && text(place.locality, 1000) === undefined) return undefined;

	for (const field of ['region', 'street', 'postalCode', 'name'])
		if (place[field] !== undefined && text(place[field]) === undefined) return undefined;

	// SAFETY: checked field by field above.
	return place as Address;
}

/** A place a record can hold: an address the views can show, or another kind of location, kept as written. */
export const isPlace = (value: Json | undefined): boolean =>
	isObject(value) && isString(value.$type) && (value.$type !== ADDRESS || address(value) !== undefined);
