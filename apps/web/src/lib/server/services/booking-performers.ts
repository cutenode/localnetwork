import { COLLECTION } from '#lib/nsid.ts';
import { parsePerformerUri } from '#lib/server/performer-uri.ts';
import type { PerformerLink, ProfileView } from '#lib/types.ts';
import { parsePublicRecordUri } from '../atproto/spaces';
import { type Core, NotFoundError, UserError } from '../core';
import type { DjListing, DjListings } from './dj-listings';
import type { Answerer, PerformerService } from './performer-registry';
import type { ProfileService } from './profiles';

/**
 * Who a booking thread is with: a DJ Find DJs lists under their own name, by their profile. A thread's `performer`
 * holds its URI.
 */
export type BookedPerformer = PerformerLink & {
	/** Who answers for them in a thread, with their side there: the DJ as its performer, the rest as managers. */
	answerers: Answerer[];
};

/** The DJ a profile URI (`at://<did>/computer.localnetwork.profile/self`) names, or null for any other URI. */
export function profileDid(uri: string): string | null {
	const parsed = parsePublicRecordUri(uri);

	return parsed?.collection === COLLECTION.profile && parsed.rkey === 'self' ? parsed.did : null;
}

/**
 * Whether a DJ takes inquiries here: staff list them, their profile has the performer section on, as in Find DJs, and
 * they turned on Take inquiries.
 */
export const takesInquiries = (listing: DjListing | null, profile: ProfileView | null) =>
	listing !== null && profile?.record.performer !== undefined && profile.record.takesInquiries === true;

/** Reads who booking threads are with, from the performer URI their opening record names. */
export class BookingPerformers {
	constructor(
		private readonly core: Pick<Core, 'rootDid'>,
		private readonly performers: Pick<PerformerService, 'answerers' | 'link' | 'links'>,
		private readonly profiles: Pick<ProfileService, 'get'>,
		private readonly listings: Pick<DjListings, 'get'>
	) {}

	/**
	 * Who a new inquiry to `uri` goes to: a DJ who takes inquiries (takesInquiries), with the people who answer for them
	 * now (PerformerService.answerers), or else why it can't be sent. `actor` can't send one to a DJ they answer for.
	 */
	async forInquiry(uri: string, actor: string): Promise<BookedPerformer> {
		const ref = parsePerformerUri(this.core.rootDid, uri);

		if (ref?.kind !== 'dj') throw new NotFoundError('That performer is not available');
		const [listing, profile] = await Promise.all([this.listings.get(ref.did), this.profiles.get(ref.did)]);

		if (!takesInquiries(listing, profile)) throw new NotFoundError('That DJ is not available');

		// The root's repo, not the index, so a change to the DJ's managers that's still syncing is already in the thread.
		const [answerers, link] = await Promise.all([this.performers.answerers(ref), this.performers.link(uri)]);

		if (answerers.some((answerer) => answerer.did === actor))
			throw new UserError("You can't send an inquiry to yourself");

		if (answerers.length === 0 || !link) throw new UserError('Nobody can answer an inquiry to this DJ yet');

		return { ...link, answerers };
	}

	/** Who answers inquiries to the performer `uri` names now, or nobody for a URI that names none. */
	async answerers(uri: string): Promise<Answerer[]> {
		const ref = parsePerformerUri(this.core.rootDid, uri);

		return ref ? this.performers.answerers(ref) : [];
	}

	/** Who a thread with `uri` is with, or null for a performer the site doesn't know. */
	async get(uri: string): Promise<PerformerLink | null> {
		return this.performers.link(uri);
	}

	/** Who threads with each of `uris` are with, by URI, leaving out performers the site doesn't know. */
	async many(uris: string[]): Promise<Map<string, PerformerLink>> {
		return this.performers.links(uris);
	}
}
