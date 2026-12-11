import { CLAIM_RELATIONSHIPS, DJ_CLAIM_RELATIONSHIPS, VENUE_CLAIM_RELATIONSHIPS } from '#lib/taxonomy/options.ts';
import type { RequestRecord, RequestView } from '#lib/types.ts';

type RequestKey = Pick<RequestView, 'repoDid' | 'rkey'>;

// A request's pages name the account that wrote it and its record key: a key is only unique within one account's
// records, so the key alone could reach someone else's request.
const requestPath = ({ repoDid, rkey }: RequestKey) => `${repoDid}/${rkey}`;

/** The requester's page for a request. */
export const requestHref = (request: RequestKey) => `/dashboard/account/requests/${requestPath(request)}`;

/** Staff's review page for a request. */
export const reviewHref = (request: RequestKey) => `/admin/requests/${requestPath(request)}`;

const DECIDED = new Map(
	Object.entries({
		approved: 'Approved and published',
		listed: 'Approved and listed in Find DJs',
		owner: 'Approved and added as an owner',
		claimed: 'Approved, and the DJ is theirs now',
		rejected: 'Rejected',
		changesRequested: 'Sent back for changes'
	})
);

/** What a decision did, from the `decided` parameter deciding redirects with to the next request or the queue. */
export const decidedNotice = (outcome: string | null) => (outcome && DECIDED.get(outcome)) || null;

/** What a claim asks about: a venue, which only an owner claims, an unclaimed DJ, whom only the DJ claims, or a project. */
export const claimTerms = (record: Pick<RequestRecord, 'space' | 'performer'>) =>
	record.space
		? {
				relationships: VENUE_CLAIM_RELATIONSHIPS,
				noun: 'venue',
				example: 'For example: our website lists me as its owner.'
			}
		: record.performer
			? {
					relationships: DJ_CLAIM_RELATIONSHIPS,
					noun: 'DJ',
					example: 'For example: I added it to my SoundCloud bio.'
				}
			: {
					relationships: CLAIM_RELATIONSHIPS,
					noun: 'project',
					example: 'For example: I added it to our SoundCloud bio.'
				};
