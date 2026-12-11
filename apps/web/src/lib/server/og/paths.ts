import type { ProjectView } from '#lib/types.ts';
import type { ShownPerformer } from '../shown-performer';

/** Where a DJ's cards live: by their DID. */
const performerBase = (ref: ShownPerformer['ref']) => `/og/dj/${ref.did}`;

/**
 * Where each card lives. A card drawn from a record carries the record's CID, so one address always shows the same card
 * and can be cached for good; an edit makes a new address.
 */
export const cardPaths = {
	project: ({ slug, cid }: Pick<ProjectView, 'slug' | 'cid'>) => `/og/project/${slug}/${cid}.png`,
	/** The mix lives in the project's record, so the project's CID names its version. */
	projectMix: ({ slug, cid }: Pick<ProjectView, 'slug' | 'cid'>, n: number) => `/og/mix/${slug}/${n}/${cid}.png`,
	/** `cid` is the version of the DJ's profile. */
	performer: (ref: ShownPerformer['ref'], cid: string) => `${performerBase(ref)}/${cid}.png`,
	/** The mix lives in the performer's record, so that record's CID names its version. */
	mix: (ref: ShownPerformer['ref'], n: number, cid: string) => `${performerBase(ref)}/mixes/${n}/${cid}.png`,
	/** A press kit's key is the root's. */
	pressKit: (epk: { rkey: string; cid: string }) => `/og/press-kit/${epk.rkey}/${epk.cid}.png`,
	artist: (mbid: string) => `/og/artist/${mbid}.png`,
	site: '/og/site.png'
};
