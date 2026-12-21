import { feeSummary, kindLabel, profileHref, stageName } from './format';
import { addressOf } from './places.ts';
import type { ListedDj, PerformerResult } from './types';

/** What a listed DJ's card shows. */
export type PerformerSummary = {
	/** The URI that names them: the DJ's profile. */
	uri: string;
	href: string;
	name: string;
	avatarUrl: string | null;
	/** What they are, like Solo DJ or Duo. */
	kind: string;
	place: string | null;
	distanceKm: number | null;
	tagline?: string;
	genres: string[];
	fee: string;
	/** Whether they take booking inquiries, which a DJ turns on. */
	inquiries: boolean;
};

/** A listed DJ, a solo act by their own name, with the genres the directory found them by. */
export function djSummary(dj: ListedDj): PerformerSummary {
	const { basics, performer = {} } = dj.profile.record;
	const city = addressOf(basics.location);

	return {
		uri: dj.profile.uri,
		href: profileHref({ did: dj.profile.did, handle: dj.handle }),
		name: stageName(dj.profile.record),
		avatarUrl: dj.profile.avatarUrl,
		kind: kindLabel('solo'),
		place: city?.locality ? `${city.locality}, ${city.country}` : null,
		distanceKm: dj.distanceKm ?? null,
		tagline: performer.tagline,
		genres: dj.genres,
		fee: feeSummary(performer),
		inquiries: dj.profile.record.takesInquiries === true
	};
}

/** A Find DJs result's card. */
export const performerSummary = (result: PerformerResult): PerformerSummary => djSummary(result.dj);
