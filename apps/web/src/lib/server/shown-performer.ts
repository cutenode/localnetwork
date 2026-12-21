import { stageName } from '#lib/format.ts';
import type { BasicsSection, Mix, PerformerSection, PerformerTeam, ProfileView } from '#lib/types.ts';
import type { PerformerPage } from './structured-data';

/**
 * A DJ as their link preview cards, structured data and mix pages read them, by their profile. Only public fields.
 */
export type ShownPerformer = {
	ref: PerformerTeam['ref'];
	/** The record whose deletion takes their pages down: the DJ's profile. */
	uri: string;
	/** The version of the record that holds their sections and mixes, which names their cards. */
	cid: string;
	/** The repo their picture and their mixes' tracklists were uploaded to: the DJ's own. */
	repo: string;
	name: string;
	/** What they are, as a card says it: DJ. */
	kind: string;
	basics: BasicsSection;
	performer: PerformerSection;
	avatarUrl: string | null;
};

/** A DJ, by their profile. */
export const djShown = (profile: ProfileView): ShownPerformer => ({
	ref: { kind: 'dj', did: profile.did },
	uri: profile.uri,
	cid: profile.cid,
	repo: profile.did,
	name: stageName(profile.record),
	kind: 'DJ',
	basics: profile.record.basics,
	performer: profile.record.performer ?? {},
	avatarUrl: profile.avatarUrl
});

/** The DJ `ref` names as the index has them now, or null for a DJ without a profile. */
export async function shownByRef(
	app: Pick<App.Locals['app'], 'profiles'>,
	ref: PerformerTeam['ref']
): Promise<ShownPerformer | null> {
	const profile = await app.profiles.get(ref.did);

	return profile && djShown(profile);
}

/** What a performer's structured data reads of them, at their page `href`. */
export const performerPage = (shown: ShownPerformer, href: string): PerformerPage => ({
	name: shown.name,
	href,
	avatarUrl: shown.avatarUrl,
	tagline: shown.performer.tagline,
	genres: shown.performer.genres,
	location: shown.basics.location,
	links: shown.basics.links
});

/** The mix an address's `param` counts to among `mixes`, from 1, with its position; undefined for none. */
export function nthMix(mixes: Mix[] | undefined, param: string): { mix: Mix; n: number } | undefined {
	const n = Number(param);
	const mix = Number.isInteger(n) && n >= 1 ? mixes?.[n - 1] : undefined;

	return mix && { mix, n };
}
