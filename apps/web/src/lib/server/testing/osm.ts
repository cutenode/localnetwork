import type { Db } from '../db';
import { silentLogger } from '../logger';
import { OsmPlaces } from '../osm-places';
import nominatim from './osm/nominatim-w279780209.json' with { type: 'json' };
import photon from './osm/photon-elsewhere.json' with { type: 'json' };

/** Photon and Nominatim's addresses in tests. Nothing is served there: `osmFixtures` answers instead. */
export const PHOTON = 'https://photon.test';

export const NOMINATIM = 'https://nominatim.test';

/** Elsewhere in Brooklyn, the first place the Photon fixture finds and the one the Nominatim fixture describes. */
export const ELSEWHERE = { elementType: 'way', elementId: 279_780_209 } as const;

/**
 * Answers Photon searches with a real Photon answer (a search for "elsewhere" near New York), and Nominatim lookups of
 * Elsewhere with a real Nominatim answer; any other lookup finds nothing. `asked` lists each URL asked, in order.
 */
export function osmFixtures() {
	const asked: URL[] = [];

	const fetch = async (input: string | URL | Request) => {
		const url = new URL(input instanceof Request ? input.url : input);
		asked.push(url);

		if (url.origin === PHOTON) return Response.json(photon);

		return Response.json(url.searchParams.get('osm_ids') === 'W279780209' ? nominatim : []);
	};

	return { asked, fetch };
}

/** An OsmPlaces that asks the fixtures, with no wait between lookups. */
export function fixtureOsmPlaces(db: Db, fetch: typeof globalThis.fetch, now?: () => number) {
	return new OsmPlaces({
		db,
		logger: silentLogger,
		photon: PHOTON,
		nominatim: NOMINATIM,
		userAgent: 'localnetwork/test (+https://localnetwork.computer)',
		fetch,
		now,
		lookupGapMs: 0
	});
}
