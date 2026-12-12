// Rank the DJs the directory lists by how well they fit a show. Each factor scores 0..1 and the
// weighted sum makes the score; notes say why in codes that clients turn into text (see
// computer.localnetwork.directory.defs#matchNote).
import type { QueryCtx } from 'happyview:ctx';
import type { matchBreakdown, matchNote } from 'happyview:lexicons/computer.localnetwork.directory.defs';
import type { Output, Params } from 'happyview:lexicons/computer.localnetwork.directory.matchPerformers';
import { integer, list, listedDjs, pageSize, text } from '../../../../lib/directory';
import { rootDid } from '../../../../lib/env';
import { normalizeGenres, similarities } from '../../../../lib/genres';
import { distanceKm, meters, type Point, point } from '../../../../lib/geo';
import { type Listed, listedProfiles, withDistance } from '../../../../lib/performers';
import { FEE_TIERS } from '../../../../lib/taxonomy';

/** A fee tier's rank, cheapest first, or undefined for one the taxonomy doesn't have. */
function tierRank(tier: string | undefined): number | undefined {
	const index = FEE_TIERS.indexOf(tier ?? '');

	return index < 0 ? undefined : index + 1;
}

const percent = (fraction: number) => Math.floor(fraction * 100 + 0.5);

/** The show a search describes, ready to score performers against. */
type Show = {
	near?: Point;
	radius: number;
	/** How many genres it wants. */
	count: number;
	/** The wanted genres (by index) each genre resembles, and how closely, so only related pairs cost anything. */
	related: Map<string, [index: number, similarity: number][]>;
	tier?: number;
	capacity?: number;
	setType?: string;
	formats: readonly string[];
};

/** How well a performer's genres cover the show's, and the ones that matched one closely. */
type GenreFit = { fit: number; matches: string[] };

/** A performer's score against the show, and its distance in km when both locations are known. */
type Scored = { result: Result; km?: number };

type Result = { total: number; inRange: boolean; factors: matchBreakdown; reasons: matchNote[]; warnings: matchNote[] };

/**
 * How well `offered` covers the show's wanted genres: the average, over those, of the best similarity to any offered
 * genre, and the offered genres that matched one closely (0.6 or more), in wanted order.
 */
function genreFit(show: Show, offered: readonly string[]): GenreFit {
	if (show.count === 0) return { fit: 1, matches: [] };

	if (offered.length === 0) return { fit: 0, matches: [] };

	// Per wanted genre, the best similarity so far and the first offered genre to reach it.
	const best: number[] = [];
	const from: string[] = [];

	for (const genre of offered)
		for (const [index, value] of show.related.get(genre) ?? [])
			if (value > (best[index] ?? 0)) {
				best[index] = value;
				from[index] = genre;
			}

	let total = 0;
	const matches = new Set<string>();

	for (let index = 0; index < show.count; index++) {
		const value = best[index] ?? 0;

		total += value;

		if (value >= 0.6) matches.add(from[index]);
	}

	return { fit: total / show.count, matches: [...matches] };
}

/** The cheapest public fee tier, so a performer fits a budget when any of its levels does. */
function cheapestTier(performer: Listed): number | undefined {
	const ranks = list(performer.section.fees).flatMap((fee) => tierRank(fee.tier) ?? []);

	return ranks.length > 0 ? Math.min(...ranks) : undefined;
}

/**
 * Scores one performer against the show: each factor in 0..1, notes on why, whether it's in range, and the distance in
 * km when both locations are known.
 */
function scorePerformer(show: Show, performer: Listed): Scored {
	const section = performer.section;
	const reasons: matchNote[] = [];
	const warnings: matchNote[] = [];

	const { fit: genre, matches } = genreFit(show, normalizeGenres(performer.genres, 12));

	if (show.count > 0) {
		if (matches.length > 0) reasons.push({ code: 'plays', genres: matches.slice(0, 3) });
		else if (genre > 0) reasons.push({ code: 'adjacentSound' });
		else warnings.push({ code: 'noGenreOverlap' });
	}

	let km: number | undefined;
	let distance = 1;
	let inRange = true;

	if (show.near) {
		const { latE6, lngE6 } = performer.basics.location ?? {};

		if (latE6 == null || lngE6 == null) {
			distance = 0.3;
			warnings.push({ code: 'locationUnknown' });
		} else {
			km = distanceKm(show.near, latE6, lngE6);

			if (km <= show.radius) {
				distance = 1 - 0.4 * (km / show.radius);
				reasons.push(km < 1 ? { code: 'local' } : { code: 'nearby', distanceM: meters(km) });
			} else if ((section.travel?.radiusKm ?? 0) >= km) {
				distance = 0.5;
				reasons.push({ code: 'travels', distanceM: meters(km) });
			} else {
				distance = 0;
				inRange = false;
				warnings.push({ code: 'outOfRange', distanceM: meters(km) });
			}
		}
	}

	let budget = 1;

	if (show.tier !== undefined) {
		const have = cheapestTier(performer);

		if (have === undefined) {
			budget = 0.6;
		} else if (have <= show.tier) {
			budget = 1 - 0.1 * (show.tier - have);
			reasons.push({ code: 'fitsBudget' });
		} else if (have === show.tier + 1) {
			budget = 0.35;
			warnings.push({ code: 'aboveBudget' });
		} else {
			budget = 0;
			warnings.push({ code: 'wellAboveBudget' });
		}
	}

	let capacity = 1;

	if (show.capacity !== undefined) {
		const range = section.capacity ?? {};

		if (range.min == null && range.max == null) {
			capacity = 0.6;
		} else {
			const low = range.min ?? 0;
			const high = range.max ?? Number.POSITIVE_INFINITY;

			if (show.capacity >= low && show.capacity <= high) {
				reasons.push({ code: 'fitsRoom' });
			} else if (show.capacity >= low / 2 && show.capacity <= high * 2) {
				capacity = 0.5;
			} else {
				capacity = 0.2;
				warnings.push({ code: show.capacity > high ? 'biggerRoom' : 'smallerRoom' });
			}
		}
	}

	let setType = 1;

	if (show.setType) {
		const offered = list(section.setTypes);

		if (offered.length === 0) {
			setType = 0.6;
		} else if (offered.includes(show.setType)) {
			reasons.push({ code: 'setType', setType: show.setType });
		} else {
			setType = 0.5;
		}
	}

	let format = 1;

	if (show.formats.length > 0) {
		const offered = list(section.formats);
		const shared = show.formats.filter((value) => offered.includes(value));

		if (offered.length === 0) {
			format = 0.6;
		} else if (shared.length > 0) {
			reasons.push({ code: 'formats', formats: shared });
		} else {
			format = 0.4;
			warnings.push({ code: 'differentSetup' });
		}
	}

	return {
		result: {
			total: 0.4 * genre + 0.25 * distance + 0.15 * budget + 0.08 * capacity + 0.07 * setType + 0.05 * format,
			inRange,
			factors: { genre, distance, budget, capacity, setType, format },
			reasons,
			warnings
		},
		km
	};
}

export default async function handle(input: Params, ctx: QueryCtx): Promise<Output> {
	const capacity = integer(input.capacity);
	const wanted = normalizeGenres(input.genres ?? [], 12);

	const show: Show = {
		near: point(input.latE6, input.lngE6),
		radius: Math.max(1, integer(input.radiusKm) ?? 50),
		count: wanted.length,
		related: new Map(),
		tier: tierRank(input.budgetTier),
		capacity: capacity !== undefined && capacity > 0 ? capacity : undefined,
		setType: text(input.setType),
		formats: input.formats ?? []
	};

	for (const [index, want] of wanted.entries())
		for (const [genre, value] of similarities(want)) {
			const related = show.related.get(genre);

			if (related) related.push([index, value]);
			else show.related.set(genre, [[index, value]]);
		}

	const includeOutOfRange = input.includeOutOfRange === true;
	const root = rootDid(ctx.env);
	// Scored newest listed first, which settles ties.
	const listed = await listedProfiles(root, await listedDjs(root, input.inactive));

	const ranked: { score: number; km: number; i: number; performer: Listed; distanceM?: number; result: Result }[] = [];

	for (const [i, performer] of listed.entries()) {
		const { result, km } = scorePerformer(show, performer);

		if (!includeOutOfRange && !result.inRange) continue;

		ranked.push({
			score: percent(result.total),
			km: km ?? Number.POSITIVE_INFINITY,
			i,
			performer,
			distanceM: km === undefined ? undefined : meters(km),
			result
		});
	}

	// Best score first, then nearest (unknown distances last), then newest.
	ranked.sort((a, b) => (a.score !== b.score ? b.score - a.score : a.km !== b.km ? (a.km < b.km ? -1 : 1) : a.i - b.i));

	// Only the page gets percentages.
	return {
		matches: ranked.slice(0, pageSize(input.limit, 30, 50)).map(({ performer, distanceM, score, result }) => ({
			performer: withDistance(performer, distanceM),
			score,
			inRange: result.inRange,
			breakdown: {
				genre: percent(result.factors.genre),
				distance: percent(result.factors.distance),
				budget: percent(result.factors.budget),
				capacity: percent(result.factors.capacity),
				setType: percent(result.factors.setType),
				format: percent(result.factors.format)
			},
			reasons: result.reasons,
			warnings: result.warnings
		}))
	};
}
