import { AtUri } from '@atproto/syntax';
import { type LatLng, toE6 } from '#lib/geo.ts';
import { type MatchCriteria, type MatchResult, noteTexts } from '#lib/matching.ts';
import { normalizeGenres } from '#lib/taxonomy/genres.ts';
import type { PerformerResult } from '#lib/types.ts';
import type { Core } from '../core';
import { type DirectoryPerformer, type DirectoryStats, type HappyViewClient, QUERY_BYTES } from '../happyview/client';
import { truncateUtf8 } from '../utf8';
import type { ProfileService } from './profiles';

export type PerformerQuery = {
	q?: string;
	near?: LatLng;
	radiusKm?: number;
	genres?: string[];
	formats?: string[];
	setTypes?: string[];
	feeTiers?: string[];
	country?: string;
	sort?: 'relevance' | 'distance' | 'recent' | 'name';
	page?: number;
	pageSize?: number;
};

export type PerformerSearchResult = { items: PerformerResult[]; total: number; page: number; pageSize: number };

/** The page asked for, and the directory params searchPerformers takes: words, place, the filters, sort, and paging. */
export function searchQuery(params: PerformerQuery) {
	const page = Math.max(1, params.page ?? 1);
	const pageSize = Math.min(60, Math.max(1, params.pageSize ?? 24));

	const query = {
		q: params.q && truncateUtf8(params.q, QUERY_BYTES),
		latE6: params.near && toE6(params.near.lat),
		lngE6: params.near && toE6(params.near.lng),
		radiusKm: params.radiusKm && Math.round(params.radiusKm),
		// The directory normalizes genres itself. Doing it here keeps the list within the lexicon's limits.
		genres: params.genres && normalizeGenres(params.genres, 20),
		formats: params.formats,
		setTypes: params.setTypes,
		feeTiers: params.feeTiers,
		country: params.country,
		sort: params.sort,
		limit: pageSize,
		cursor: page > 1 ? String((page - 1) * pageSize) : undefined
	};

	return { page, pageSize, query };
}

/**
 * Find DJs: the DJs staff list, searched by the directory (`searchPerformers`), with each DJ's handle from the accounts
 * this app knows, for links to their profile, and `/match`'s ranking (`matchPerformers`) and the counts (`getStats`) of
 * the same performers, all without DJs whose account isn't active.
 */
export class PerformerSearch {
	constructor(
		private readonly core: Pick<Core, 'accounts' | 'accountStatuses' | 'logger' | 'rootDid'>,
		private readonly directory: HappyViewClient,
		private readonly profiles: Pick<ProfileService, 'toView'>
	) {}

	async search(params: PerformerQuery): Promise<PerformerSearchResult> {
		const { page, pageSize, query } = searchQuery(params);

		const output = await this.directory.query('searchPerformers', {
			...query,
			inactive: this.core.accountStatuses.inactive()
		});

		return { items: await this.toResults(output.performers), total: output.total, page, pageSize };
	}

	/** How many DJs are listed, and their genres and cities, most common first. */
	stats(): Promise<DirectoryStats> {
		return this.directory.query('getStats', { inactive: this.core.accountStatuses.inactive() });
	}

	/** The listed DJs that fit `criteria` best, best first. */
	async match(criteria: MatchCriteria, limit = 30): Promise<MatchResult[]> {
		const { matches } = await this.directory.query('matchPerformers', {
			latE6: criteria.location && toE6(criteria.location.lat),
			lngE6: criteria.location && toE6(criteria.location.lng),
			radiusKm: Math.round(criteria.radiusKm),
			genres: normalizeGenres(criteria.genres),
			budgetTier: criteria.budgetTier,
			capacity: criteria.capacity,
			setType: criteria.setType,
			formats: criteria.formats,
			limit,
			inactive: this.core.accountStatuses.inactive()
		});

		const candidates = await this.toResults(matches.map((match) => match.performer));

		return matches.flatMap((match) => {
			const candidate = candidates.find((result) => uriOf(result) === uriOf(match.performer));

			if (!candidate) return [];

			return [
				{
					candidate,
					score: match.score,
					breakdown: match.breakdown,
					reasons: noteTexts(match.reasons),
					warnings: noteTexts(match.warnings)
				}
			];
		});
	}

	/** Each found DJ the app can show, in order, with their handle. */
	private async toResults(found: DirectoryPerformer[]): Promise<PerformerResult[]> {
		const dids = found.flatMap((performer) => ('profile' in performer ? [new AtUri(performer.profile.uri).host] : []));
		const accounts = await this.core.accounts.views(dids);

		return found.flatMap((performer): PerformerResult[] => {
			if (!('profile' in performer)) return [];

			const { uri, cid, record, genres, distanceM } = performer.profile;
			const did = new AtUri(uri).host;
			const profile = this.profiles.toView(did, uri, cid, record);

			if (!profile) return [];

			return [
				{
					kind: 'dj',
					dj: {
						profile,
						handle: accounts.get(did).handle,
						genres,
						...(distanceM !== undefined && { distanceKm: distanceM / 1000 })
					}
				}
			];
		});
	}
}

/** The URI a result or a directory performer names. */
function uriOf(performer: PerformerResult | DirectoryPerformer): string | null {
	if ('kind' in performer) return performer.dj.profile.uri;

	return 'profile' in performer ? performer.profile.uri : null;
}
