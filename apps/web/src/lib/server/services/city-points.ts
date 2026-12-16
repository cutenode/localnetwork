import { createHash } from 'node:crypto';
import { isValidLatLng, toE6 } from '#lib/geo.ts';
import { COLLECTION } from '#lib/nsid.ts';
import { addressOf, type Place } from '#lib/places.ts';
import type { RecordLocation } from '#lib/types.ts';
import { isValidRecord, validateRecord } from '../atproto/lexicons';
import { xrpcErrorName } from '../atproto/repo-client';
import type { Core } from '../core';
import { nowIso } from '../db';
import type { IndexedRepo } from '../happyview/indexed';

/** A city as people's records name it: `community.lexicon.location.address`'s locality, region and country. */
type CityAddress = { locality: string; region?: string; country: string };

/** A city's point, in millionths of a degree. */
export type CityPoint = { latE6: number; lngE6: number };

/** What pointOf reads of a `computer.localnetwork.city` record. */
type PointRecord = { geo: { latitude: string; longitude: string } };

/** Uppercases ASCII letters only, as the directory's SQL compares city names (`upper(... COLLATE "C")`). */
const asciiUpper = (text: string) => text.replace(/[a-z]/g, (letter) => letter.toUpperCase());

/**
 * The key of a city's `computer.localnetwork.city` record: a hash of its country, region (empty without one) and name,
 * compared the way the directory joins them, so one city has one key whatever case it was typed in.
 */
export function cityKey({ locality, region, country }: CityAddress): string {
	const parts = [country, region ?? '', locality].map(asciiUpper);

	return createHash('sha256').update(parts.join('\n')).digest('hex').slice(0, 32);
}

const placeAddress = ({ city, region, country }: Pick<Place, 'city' | 'region' | 'country'>): CityAddress => ({
	locality: city,
	...(region && { region }),
	country
});

/**
 * The places that can have a point: two with no region, the same name and the same country would share a key, so
 * neither gets one.
 */
function unambiguous(places: Place[]): Place[] {
	const keys = places.map((place) => cityKey(placeAddress(place)));

	return places.filter((place, index) => place.region || keys.indexOf(keys[index]) === keys.lastIndexOf(keys[index]));
}

/**
 * Public points for the cities the city search finds (LOC-1512): the root writes one `computer.localnetwork.city` per
 * city, the first time a search finds it, so the directory can measure distances to people who name the city without
 * keeping coordinates in their own records. A city nobody has searched has none.
 */
export class CityPoints {
	constructor(
		private readonly core: Pick<Core, 'root' | 'rootDid' | 'logger'>,
		private readonly repos: Pick<IndexedRepo, 'getRecord'>
	) {}

	/**
	 * The point of the city a record's `location` names, matched on its exact locality, region and country (ASCII case
	 * aside), as the directory measures distances. Null when it isn't an address with a locality, or no search has
	 * found that city yet.
	 */
	async pointOf(location: RecordLocation | undefined): Promise<CityPoint | null> {
		const address = addressOf(location);

		if (!address?.locality) return null;
		const key = cityKey({ ...address, locality: address.locality });
		const found = await this.repos.getRecord(this.core.rootDid, COLLECTION.city, key);

		if (!found || !isValidRecord<PointRecord>(COLLECTION.city, found.value)) return null;
		const [lat, lng] = [Number(found.value.geo.latitude), Number(found.value.geo.longitude)];

		return isValidLatLng(lat, lng) ? { latE6: toE6(lat), lngE6: toE6(lng) } : null;
	}

	/**
	 * Writes a point for each of `places` (GeoNames results from the city search) that has none yet. It never changes a
	 * point that's there, and a failure is logged, not thrown, so the search still answers.
	 */
	async record(places: Place[]): Promise<void> {
		const found = unambiguous(places);

		if (found.length === 0) return;

		try {
			const root = await this.core.root();
			const createdAt = nowIso();
			let written = 0;

			for (const place of found) {
				const address = placeAddress(place);

				const record = validateRecord(COLLECTION.city, {
					address,
					geo: { latitude: String(place.latE6 / 1e6), longitude: String(place.lngE6 / 1e6) },
					source: 'geonames',
					createdAt
				});

				try {
					// Without a version, the PDS only makes it: a point that's already there is kept as it is.
					await root.putRecord({ collection: COLLECTION.city, rkey: cityKey(address), record, swapRecord: null });
					written++;
				} catch (error) {
					if (xrpcErrorName(error) !== 'InvalidSwap') throw error;
				}
			}

			this.core.logger.info('wrote city points', { found: found.length, written });
		} catch (error) {
			this.core.logger.warn("couldn't write city points", { err: error, places: found.length });
		}
	}
}
