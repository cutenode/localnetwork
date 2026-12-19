import { z } from 'zod';
import { type OsmElement, type OsmType, NIGHTLIFE_TAGS, osmShort, parseOsmElement } from '#lib/osm.ts';
import type { VenueRecord } from '#lib/types.ts';
import type { OsmPlaceOption } from '#lib/venues.ts';
import { type Db, parseJson } from './db';
import type { Logger } from './logger';
import { RateLimiter } from './rate-limit';

/** A place as Nominatim's lookup describes it: what a venue picked from it is made of, plus its OSM tags. */
export type OsmPlace = {
	element: OsmElement;
	name: string;
	address: VenueRecord['address'];
	geo: NonNullable<VenueRecord['geo']>;
	/** Its tags as Nominatim gives them: its main one (`amenity=bar`) and the extra ones (`opening_hours`, `website`...). */
	tags: Record<string, string>;
};

const photonResponse = z.object({
	features: z.array(
		z.object({
			geometry: z.object({ coordinates: z.tuple([z.number(), z.number()]) }),
			properties: z.object({
				osm_type: z.string(),
				osm_id: z.number(),
				name: z.string().optional(),
				housenumber: z.string().optional(),
				street: z.string().optional(),
				city: z.string().optional(),
				countrycode: z.string().optional()
			})
		})
	)
});

const nominatimLookup = z.array(
	z.object({
		osm_type: z.enum(['node', 'way', 'relation']),
		osm_id: z.number(),
		lat: z.string(),
		lon: z.string(),
		name: z.string(),
		category: z.string(),
		type: z.string(),
		address: z.record(z.string(), z.string()),
		extratags: z.record(z.string(), z.string()).nullish()
	})
);

/** How long a typeahead answer is reused, and how many are kept. */
const SEARCH_TTL_MS = 10 * 60_000;

const SEARCH_CACHE_SIZE = 500;

/** How long a looked-up place is reused before Nominatim is asked again: the city search's 30 days. */
const LOOKUP_TTL_MS = 30 * 86_400_000;

/** How many places a search suggests. */
const SEARCH_LIMIT = 6;

/** How long a search that waits for Photon's budget sleeps between tries: the budget's one call a second. */
const PHOTON_GAP_MS = 1_000;

/** Nominatim's usage policy allows one request a second at most. */
const LOOKUP_GAP_MS = 1_000;

/**
 * OpenStreetMap places for the venue picker, only ever asked from this server. Photon answers typeahead (it's built
 * for it, and komoot's public instance is fair use), with answers kept briefly and the whole app held to a few calls a
 * second. Nominatim fills a place once someone picks it, one call a second at most as its policy asks, never for
 * typeahead, and its answer is kept for 30 days. Both name the project's address as the contact in the User-Agent.
 * With either URL unset, the picker offers only Local Network's own venues.
 */
export class OsmPlaces {
	readonly #searches = new Map<string, { at: number; places: OsmPlaceOption[] }>();

	/** The whole app's share of Photon: bursts of 5, then 1 call a second. */
	readonly #photon: RateLimiter;

	/** Lookups wait their turn here, one a second. */
	#lookups: Promise<unknown> = Promise.resolve();

	#lastLookup = 0;

	constructor(
		private readonly deps: {
			db: Db;
			logger: Logger;
			photon?: string;
			nominatim?: string;
			userAgent: string;
			fetch?: typeof fetch;
			now?: () => number;
			lookupGapMs?: number;
		}
	) {
		this.#photon = new RateLimiter(5, 1, () => this.now());
	}

	get enabled(): boolean {
		return !!(this.deps.photon && this.deps.nominatim);
	}

	private now() {
		return (this.deps.now ?? Date.now)();
	}

	/**
	 * Nightlife places whose name matches `query`, nearest `near` first. Nothing when Photon fails, or when the app's
	 * share of Photon is spent, unless `wait` is set: staff's backfill waits its turn, where typeahead gives up.
	 */
	async search(
		query: string,
		near: { latE6: number; lngE6: number },
		{ wait = false }: { wait?: boolean } = {}
	): Promise<OsmPlaceOption[]> {
		const q = query.trim().replace(/\s+/g, ' ').slice(0, 100);

		if (q.length < 2 || !this.enabled) return [];
		// Two decimals is about a kilometre, close enough to share answers across one city.
		const lat = (near.latE6 / 1e6).toFixed(2);
		const lon = (near.lngE6 / 1e6).toFixed(2);
		const key = `${q.toLowerCase()}|${lat}|${lon}`;
		const cached = this.#searches.get(key);

		if (cached && this.now() - cached.at < SEARCH_TTL_MS) return cached.places;

		while (!this.#photon.take('photon')) {
			if (!wait) {
				this.deps.logger.info('skipped a place search, Photon budget spent', { query: q });

				return [];
			}

			await new Promise((resolve) => setTimeout(resolve, PHOTON_GAP_MS));
		}

		let places: OsmPlaceOption[];

		try {
			places = await this.photon(q, lat, lon);
		} catch (error) {
			this.deps.logger.warn('place search failed', { err: error, query: q });

			return [];
		}

		if (this.#searches.size >= SEARCH_CACHE_SIZE) this.#searches.delete(this.#searches.keys().next().value!);
		this.#searches.set(key, { at: this.now(), places });

		return places;
	}

	/** The place, as stored if looked up in the last 30 days, else from Nominatim. Null when OSM has no such place. */
	async lookup(element: OsmElement): Promise<OsmPlace | null> {
		if (!this.enabled) return null;

		const stored = await this.deps.db
			.selectFrom('osmPlace')
			.selectAll()
			.where('osmType', '=', element.elementType)
			.where('osmId', '=', element.elementId)
			.executeTakeFirst();

		if (stored && this.now() - Date.parse(stored.fetchedAt) < LOOKUP_TTL_MS)
			return parseJson<OsmPlace | null>(stored.place, null);

		const place = await this.turn(() => this.nominatim(element));

		if (!place) return null;
		const json = JSON.stringify(place);
		const fetchedAt = new Date(this.now()).toISOString();

		await this.deps.db
			.insertInto('osmPlace')
			.values({ osmType: element.elementType, osmId: element.elementId, place: json, fetchedAt })
			.onConflict((oc) => oc.columns(['osmType', 'osmId']).doUpdateSet({ place: json, fetchedAt }))
			.execute();

		return place;
	}

	/** Runs `call` once the last lookup is a second old, one at a time. */
	private turn<T>(call: () => Promise<T>): Promise<T> {
		const gap = this.deps.lookupGapMs ?? LOOKUP_GAP_MS;

		const next = this.#lookups.then(async () => {
			const wait = this.#lastLookup + gap - this.now();

			if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
			this.#lastLookup = this.now();

			return call();
		});

		this.#lookups = next.catch(() => undefined);

		return next;
	}

	private get(url: URL) {
		return (this.deps.fetch ?? fetch)(url, {
			headers: { 'user-agent': this.deps.userAgent },
			signal: AbortSignal.timeout(5_000)
		});
	}

	private async photon(q: string, lat: string, lon: string): Promise<OsmPlaceOption[]> {
		const url = new URL('/api', this.deps.photon);
		url.searchParams.set('q', q);
		url.searchParams.set('lat', lat);
		url.searchParams.set('lon', lon);
		url.searchParams.set('limit', String(SEARCH_LIMIT));

		for (const tag of NIGHTLIFE_TAGS) url.searchParams.append('osm_tag', tag);
		const response = await this.get(url);

		if (!response.ok) throw new Error(`photon ${response.status}`);

		return photonResponse.parse(await response.json()).features.flatMap(({ properties: place }) => {
			const element = parseOsmElement(`${place.osm_type}${place.osm_id}`);

			if (!element || !place.name || !place.countrycode) return [];
			const street = [place.housenumber, place.street].filter(Boolean).join(' ');

			return [
				{
					osm: osmShort(element),
					name: place.name,
					...(street && { street }),
					...(place.city && { locality: place.city }),
					country: place.countrycode.toUpperCase()
				}
			];
		});
	}

	private async nominatim(element: OsmElement): Promise<OsmPlace | null> {
		const url = new URL('/lookup', this.deps.nominatim);
		url.searchParams.set('osm_ids', osmShort(element));
		url.searchParams.set('format', 'jsonv2');
		url.searchParams.set('addressdetails', '1');
		url.searchParams.set('extratags', '1');
		const response = await this.get(url);

		if (!response.ok) throw new Error(`nominatim ${response.status}`);
		const [found] = nominatimLookup.parse(await response.json());
		const country = found?.address.country_code;

		if (!found || !country) {
			this.deps.logger.info('OpenStreetMap has no such place', { osm: osmShort(element) });

			return null;
		}

		const { address: parts } = found;
		const street = [parts.house_number, parts.road].filter(Boolean).join(' ');
		const locality = parts.city ?? parts.town ?? parts.village ?? parts.hamlet;

		return {
			element: { elementType: found.osm_type satisfies OsmType, elementId: found.osm_id },
			name: found.name,
			address: {
				country: country.toUpperCase(),
				...(locality && { locality }),
				...(parts.state && { region: parts.state }),
				...(street && { street }),
				...(parts.postcode && { postalCode: parts.postcode })
			},
			geo: { latitude: found.lat, longitude: found.lon },
			tags: { [found.category]: found.type, ...found.extratags }
		};
	}
}
