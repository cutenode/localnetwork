import type { PerformerTeam } from '#lib/types.ts';

/** Where a DJ's cards live: by their DID. */
const performerBase = (ref: PerformerTeam['ref']) => `/og/dj/${ref.did}`;

/**
 * Where each card lives. A card drawn from a record carries the record's CID, so one address always shows the same card
 * and can be cached for good; an edit makes a new address.
 */
export const cardPaths = {
	/** `cid` is the version of the DJ's profile. Their next gig changes apart from it, so the card is drawn hourly. */
	performer: (ref: PerformerTeam['ref'], cid: string) => `${performerBase(ref)}/${cid}.png`,
	/** The mix lives in the performer's record, so that record's CID names its version. */
	mix: (ref: PerformerTeam['ref'], n: number, cid: string) => `${performerBase(ref)}/mixes/${n}/${cid}.png`,
	/** A set's card draws from the DJ's profile too, so a hash of what it shows names its version (set-card.ts). */
	set: (did: string, rkey: string, version: string) => `/og/dj/${did}/sets/${rkey}/${version}.png`,
	/** A DJ who hasn't claimed their page, by their record in the root's repo. */
	unclaimedDj: (dj: { rkey: string; cid: string }) => `/og/unclaimed-dj/${dj.rkey}/${dj.cid}.png`,
	/** A press kit's key is the root's. */
	pressKit: (epk: { rkey: string; cid: string }) => `/og/press-kit/${epk.rkey}/${epk.cid}.png`,
	artist: (mbid: string) => `/og/artist/${mbid}.png`,
	site: '/og/site.png'
};
