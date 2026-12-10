import type { BasicsSection, PerformerRef, PerformerSection, ProfileView } from '#lib/types.ts';

/**
 * A DJ as their link preview cards read them, by their profile. Only public fields.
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
