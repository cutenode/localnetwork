import type { BasicsSection, PerformerRef, PerformerSection, ProfileView } from '#lib/types.ts';
import type { PerformerPage } from './structured-data';

/**
 * A DJ as their link preview cards, structured data and mix pages read them, by their profile. Only public fields.
 */
export type ShownPerformer = {
	ref: Extract<PerformerRef, { kind: 'dj' }>;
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
	name: profile.record.basics.name,
	kind: 'DJ',
	basics: profile.record.basics,
	performer: profile.record.performer ?? {},
	avatarUrl: profile.avatarUrl
});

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
