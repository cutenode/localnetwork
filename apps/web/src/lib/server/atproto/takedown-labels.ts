import { AtpAgent, BSKY_LABELER_DID, type ComAtprotoLabelDefs } from '@atproto/api';
import { getServiceEndpoint } from '@atproto/common-web';
import { LRUCache } from 'lru-cache';
import type { Logger } from '../logger';
import type { IdentityResolver } from './identity';

/** What a labeler applies to take an account or record off the network: for good, or for a while. */
const TAKEDOWN_VALUES = new Set(['!takedown', '!suspend']);

/** A takedown label in force: who applied it, which one, and when. */
export type Takedown = { src: string; val: string; cts: string };

/** A labeler's labels on `subjects` (DIDs or at:// URIs), as `com.atproto.label.queryLabels` answers. */
export type LabelQuery = (subjects: string[]) => Promise<ComAtprotoLabelDefs.Label[]>;

/** A takedown in force on any of `subjects`, or null. Throws when the labeler can't be asked. */
export type TakedownLookup = (subjects: string[]) => Promise<Takedown | null>;

/** How long an answer is reused before the labeler is asked again, as account statuses are. */
const FRESH_MS = 30 * 60_000;

/** How long asking the labeler may take. */
const QUERY_TIMEOUT_MS = 5_000;

/** The most answers kept; the least recently read go first. */
const KEPT = 10_000;

/**
 * A takedown among `labels` still in force at `now`: a labeler's latest label of each value on each subject wins, so a
 * negation after it lifts it, and an expired one has lapsed.
 */
export function takedownOf(labels: ComAtprotoLabelDefs.Label[], now = Date.now()): Takedown | null {
	const latest = new Map<string, ComAtprotoLabelDefs.Label>();

	for (const label of labels) {
		if (!TAKEDOWN_VALUES.has(label.val)) continue;
		const key = `${label.src} ${label.uri} ${label.val}`;
		const seen = latest.get(key);

		if (!seen || Date.parse(label.cts) >= Date.parse(seen.cts)) latest.set(key, label);
	}

	const inForce = latest
		.values()
		.find((label) => !label.neg && (label.exp === undefined || Date.parse(label.exp) > now));

	return inForce ? { src: inForce.src, val: inForce.val, cts: inForce.cts } : null;
}

/**
 * `com.atproto.label.queryLabels` from `labeler`'s labeler service, as its DID document names it, through the guarded
 * fetch. Only that labeler's own labels count.
 */
export function labelerQuery(
	identity: Pick<IdentityResolver, 'resolveDidDocument' | 'serviceApiFetch'>,
	labeler: string
): LabelQuery {
	return async (subjects) => {
		const service = getServiceEndpoint(await identity.resolveDidDocument(labeler), {
			id: '#atproto_labeler',
			type: 'AtprotoLabeler'
		});

		if (!service) throw new Error(`${labeler} has no labeler service`);

		// The guarded fetch takes only requests that refuse redirects.
		const fetch: typeof globalThis.fetch = (input, init) =>
			identity.serviceApiFetch(input, { ...init, redirect: 'error' });

		const agent = new AtpAgent({ service, fetch });

		const { data } = await agent.com.atproto.label.queryLabels(
			{ uriPatterns: subjects, sources: [labeler], limit: 250 },
			{ signal: AbortSignal.timeout(QUERY_TIMEOUT_MS) }
		);

		return data.labels;
	};
}

/** Asks `query` for a takedown in force on any of the subjects. */
export const takedownLookup =
	(query: LabelQuery, now = () => Date.now()): TakedownLookup =>
	async (subjects) =>
		takedownOf(await query(subjects), now());

/**
 * `lookup`'s answers, kept for half an hour: one seen before answers at once and is asked again in the background once
 * it's older. A labeler that can't be asked leaves the subjects as they were last seen, or not taken down when it never was:
 * pages fail open, as they do for an account whose PDS can't be asked.
 */
export function cachedTakedowns(lookup: TakedownLookup, logger: Logger, freshMs = FRESH_MS): TakedownLookup {
	const kept = new LRUCache<string, Takedown | false>({
		max: KEPT,
		ttl: freshMs,
		allowStale: true,
		fetchMethod: async (key, stale) => {
			try {
				return (await lookup(key.split(' '))) ?? false;
			} catch (error) {
				logger.warn('could not ask the moderation labeler about a page', { err: error, subjects: key });

				return stale ?? false;
			}
		}
	});

	return async (subjects) => (await kept.fetch(subjects.join(' '))) || null;
}

/** Who applied `takedown`, for staff: Bluesky's moderation service by name, any other labeler by its DID. */
export const labelerName = ({ src }: Takedown) => (src === BSKY_LABELER_DID ? "Bluesky's moderation service" : src);
