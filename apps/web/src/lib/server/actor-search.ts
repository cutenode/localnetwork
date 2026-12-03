import { z } from 'zod';
import type { ActorSuggestion } from '#lib/actors.ts';
import type { Logger } from './logger';

/** tern (https://tangled.org/jola.dev/tern), cove.town's account typeahead over every Atmosphere account it has seen. */
export const TERN = 'https://typeahead.cove.town';

// The service's alias for Bluesky's typeahead query, so any AppView that answers it can stand in for tern.
// ast-grep-ignore: no-direct-pds-read
const TYPEAHEAD = '/xrpc/app.bsky.actor.searchActorsTypeahead';

/** Where Bluesky serves avatars from. Only these load: the CSP's img-src lists this origin and no other. */
export const AVATAR_ORIGIN = 'https://cdn.bsky.app';

/** Bluesky's moderation service, the one labeler whose takedowns the suggestions follow. */
const BLUESKY_MODERATION = 'did:plc:ar7c4by46qjdydhdevvrndac';

/** Labels that keep an account out of every suggestion: Bluesky took it down, suspended it or hides it. */
const HIDDEN = new Set(['!takedown', '!suspend', '!hide']);

/** The label an account sets on itself to stay out of what signed-out visitors see. */
const NO_UNAUTHENTICATED = '!no-unauthenticated';

const LIMIT = 5;

// Asks for more than it shows, so the accounts its labels leave out don't empty the list.
const ASK = 10;

const TTL_MS = 10 * 60_000;

const MAX_CACHED = 500;

const typeaheadResponse = z.object({
	actors: z.array(
		z.object({
			did: z.string(),
			handle: z.string(),
			displayName: z.string().optional(),
			avatar: z.string().optional(),
			labels: z
				.array(
					z.object({
						src: z.string(),
						val: z.string(),
						cts: z.string().optional(),
						neg: z.boolean().optional(),
						exp: z.string().optional()
					})
				)
				.optional()
		})
	)
});

type Labels = NonNullable<z.infer<typeof typeaheadResponse>['actors'][number]['labels']>;

/** A suggestion, and whether signed-out visitors may see it. */
type Found = { actor: ActorSuggestion; public: boolean };

/**
 * The values of `labels` that hold now from Bluesky's moderation service or the account itself (`did`). Labels apply
 * in the order they were made, so a later negation takes back an earlier label, and an expired one counts for nothing.
 */
function activeLabels(did: string, labels: Labels, now: number): Set<string> {
	const active = new Set<string>();
	const trusted = labels.filter((label) => label.src === BLUESKY_MODERATION || label.src === did);

	for (const label of trusted.toSorted((a, b) => (a.cts ?? '').localeCompare(b.cts ?? ''))) {
		const expired = label.exp !== undefined && Date.parse(label.exp) <= now;

		if (label.neg || expired) active.delete(label.val);
		else active.add(label.val);
	}

	return active;
}

/**
 * The account typeahead behind every account field, from the sign-in page to adding staff. HappyView only keeps the
 * display names of the accounts this site lists, so prefix searches over everyone go to tern (or the service
 * ACTOR_SEARCH names), from the server: visitors' keystrokes and addresses stay here, the CSP's connect-src stays
 * 'self', and a short in-memory cache answers repeats without asking again. tern returns accounts Bluesky banned, with
 * their labels, so the labels decide what's shown. With ACTOR_SEARCH=none it finds nothing.
 */
export class ActorSearch {
	private readonly cache = new Map<string, { at: number; found: Found[] }>();

	constructor(
		private readonly deps: {
			logger: Logger;
			/** The service's origin, or undefined to find nothing. */
			service?: string;
			userAgent: string;
			fetch?: typeof fetch;
			now?: () => number;
		}
	) {}

	/** Accounts whose handle or name starts with `query`. Signed out, accounts that asked not to be shown are left out. */
	async search(query: string, { signedIn }: { signedIn: boolean }): Promise<ActorSuggestion[]> {
		const term = query.trim().replace(/^@/, '').toLowerCase().slice(0, 100);

		// A DID or a page link (an act's, in the lineup and block fields) is already exact, so it isn't searched for.
		const exact = term.startsWith('did:') || term.includes('/');

		if (term.length < 2 || exact || !this.deps.service) return [];
		const now = (this.deps.now ?? Date.now)();
		const cached = this.cache.get(term);
		let found = cached && now - cached.at < TTL_MS ? cached.found : undefined;

		if (!found) {
			try {
				found = await this.ask(this.deps.service, term, now);
			} catch (error) {
				this.deps.logger.warn('actor typeahead failed', { err: error, term });

				return [];
			}

			// A Map keeps insertion order, so the first key is the oldest entry.
			this.cache.delete(term);
			const [oldest] = this.cache.keys();

			if (oldest !== undefined && this.cache.size >= MAX_CACHED) this.cache.delete(oldest);
			this.cache.set(term, { at: now, found });
		}

		return found
			.filter((entry) => signedIn || entry.public)
			.slice(0, LIMIT)
			.map((entry) => entry.actor);
	}

	private async ask(service: string, term: string, now: number): Promise<Found[]> {
		const url = new URL(TYPEAHEAD, service);
		url.searchParams.set('q', term);
		url.searchParams.set('limit', String(ASK));

		const response = await (this.deps.fetch ?? fetch)(url, {
			headers: { 'user-agent': this.deps.userAgent },
			signal: AbortSignal.timeout(3_000)
		});

		if (!response.ok) throw new Error(`searchActorsTypeahead ${response.status}`);
		const { actors } = typeaheadResponse.parse(await response.json());

		return actors.flatMap(({ did, handle, displayName, avatar, labels = [] }): Found[] => {
			const active = activeLabels(did, labels, now);

			if ([...HIDDEN].some((value) => active.has(value))) return [];

			const actor = {
				did,
				handle,
				displayName: displayName?.trim() || undefined,
				avatar: avatar?.startsWith(`${AVATAR_ORIGIN}/`) ? avatar : undefined
			};

			return [{ actor, public: !active.has(NO_UNAUTHENTICATED) }];
		});
	}
}
