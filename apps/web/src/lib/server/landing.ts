import { feeSummary, placeLabel } from '#lib/format.ts';
import type { MatchCriteria } from '#lib/matching.ts';
import type { CityPoints } from '#lib/server/services/city-points.ts';
import type { PerformerSearch } from '#lib/server/services/performers.ts';
import type { PerformerResult, PerformerSection } from '#lib/types.ts';

/** How many of the newest listings to look through for one with enough filled in to show. */
const CANDIDATES = 12;

/** A found DJ's basics and performer section, which a listing's example reads. */
export function sectionsOf({ dj }: PerformerResult) {
	const performer: PerformerSection = dj.profile.record.performer ?? {};

	return { basics: dj.profile.record.basics, performer };
}

/** A real listing from the directory, as the landing pages show it, and the directory's totals. */
export async function directorySample(performers: Pick<PerformerSearch, 'search' | 'stats'>) {
	const [recent, stats] = await Promise.all([
		performers.search({ sort: 'recent', pageSize: CANDIDATES }),
		performers.stats()
	]);

	const isComplete = (result: PerformerResult) => {
		const { performer } = sectionsOf(result);

		return !!performer.tagline && !!feeSummary(performer) && (performer.genres?.length ?? 0) > 0;
	};

	return {
		example: recent.items.find(isComplete) ?? recent.items.at(0) ?? null,
		djs: stats.total,
		cities: stats.cityCount
	};
}

/** The night a landing page asks the matcher about: the example listing's main sound, near its city's point. */
export async function sampleNight(example: PerformerResult, points: Pick<CityPoints, 'pointOf'>) {
	const { basics, performer } = sectionsOf(example);
	const genre = performer.genres?.at(0);

	if (!genre) return null;

	const point = basics.location && (await points.pointOf(basics.location));
	const location = point ? { lat: point.latE6 / 1e6, lng: point.lngE6 / 1e6 } : undefined;
	const place = basics.location ? placeLabel({ location: basics.location }) : '';
	const criteria: MatchCriteria = { genres: [genre], location, radiusKm: 50 };

	// The same search on /match, so the full shortlist is a click away.
	const search = new URLSearchParams({ go: '1', genres: genre, radius: '50' });

	if (location) {
		search.set('place', place);
		search.set('lat', String(location.lat));
		search.set('lng', String(location.lng));
	}

	return { criteria, genre, place: location ? place : null, href: `/match?${search}` };
}
