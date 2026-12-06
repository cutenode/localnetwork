import { accountLabel, profileHref } from '#lib/format.ts';
import { performerUri } from '#lib/server/performer-uri.ts';
import type { PerformerTeam, Viewer } from '#lib/types.ts';
import type { Core } from '../core';
import type { PerformerService } from './performer-registry';
import type { ProfileService } from './profiles';
import type { SharedSpaces } from './shared-spaces';

/**
 * A DJ as the pages that act for them read them: their link, and the key of their own space once they have one. Every
 * change checks who may make it again, against the root's repo.
 */
export class PerformerTeams {
	constructor(
		private readonly core: Core,
		private readonly performers: PerformerService,
		private readonly sharedSpaces: SharedSpaces,
		private readonly profiles: Pick<ProfileService, 'get'>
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
}
