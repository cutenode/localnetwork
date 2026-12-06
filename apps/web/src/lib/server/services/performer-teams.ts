import type { Capability } from '#lib/capabilities.ts';
import { accountLabel, profileHref } from '#lib/format.ts';
import { performerUri } from '#lib/server/performer-uri.ts';
import type { PerformerTeam, Viewer } from '#lib/types.ts';
import { parseSpaceUri } from '../atproto/spaces';
import type { Core } from '../core';
import type { ManagerSpaces } from './manager-spaces';
import type { PerformerService } from './performer-registry';
import type { ProfileService } from './profiles';
import { hasCapability, type LiveSpace, type SharedSpaces } from './shared-spaces';

/** What managing a performer's press kits takes. */
const MANAGES: Capability = 'presskits.manage';

/**
 * A DJ as the pages that act for them read them: their link, and the key of their own space once they have one. Every
 * change checks who may make it again, against the root's repo. A change to the people in a DJ's space reaches the
 * spaces that follow them (syncSpaces).
 */
export class PerformerTeams {
	constructor(
		private readonly core: Core,
		private readonly performers: PerformerService,
		private readonly sharedSpaces: SharedSpaces,
		private readonly profiles: Pick<ProfileService, 'get'>,
		/** Keeps a performer's press kit spaces and booking threads in step with its people. */
		private readonly managerSpaces: ManagerSpaces
	) {}

	/** A DJ's team, from the index: their name, page and picture, and their space's key. */
	async forDj(did: string): Promise<PerformerTeam> {
		const [account, profile, own] = await Promise.all([
			this.core.accounts.view(did),
			this.profiles.get(did),
			this.performers.forDj(did)
		]);

		return {
			ref: { kind: 'dj', did },
			uri: performerUri(this.core.rootDid, { kind: 'dj', did }),
			kind: 'dj',
			name: profile?.record.basics.name ?? accountLabel(account),
			href: profileHref(account),
			avatarUrl: profile?.avatarUrl ?? null,
			key: own?.skey ?? null
		};
	}

	/** A DJ's team once their own space exists, which the DJ starts the first time they need it. */
	async ensureDjSpace(actor: Viewer, did: string): Promise<PerformerTeam> {
		await this.sharedSpaces.createDj(actor, did);

		return this.forDj(did);
	}

	/**
	 * Brings a DJ's press kit spaces and booking threads in line with the people in their space, after a change to them:
	 * press kits follow who holds presskits.manage, threads who answers their bookings.
	 */
	async syncSpaces(live: LiveSpace): Promise<void> {
		const skey = parseSpaceUri(live.space)?.skey;
		const performer = live.kind === 'performer' && skey ? await this.performers.byKey(skey) : null;

		if (!skey || performer?.kind !== 'dj') return;
		const ref = { kind: 'dj' as const, did: performer.did };

		const pressKits = [...live.people.values()].flatMap((person) =>
			hasCapability(live.kind, person, MANAGES) ? [person.subject] : []
		);

		const answerers = await this.performers.answerers(ref);

		await this.managerSpaces.sync(
			{ uri: performer.uri, skey },
			{ pressKits: [...new Set([performer.did, ...pressKits])], bookings: answerers.map((answerer) => answerer.did) }
		);
	}
}
