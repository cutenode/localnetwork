import { type Capability, capabilitiesIn } from '#lib/capabilities.ts';
import { accountLabel, profileHref, stageName } from '#lib/format.ts';
import { parsePerformerUri, performerUri } from '#lib/server/performer-uri.ts';
import { SPACE_TYPE } from '#lib/nsid.ts';
import type { PerformerTeam, Viewer } from '#lib/types.ts';
import { memberSpacePolicy } from '../atproto/repo-client';
import { backstageSpace, parseSpaceUri } from '../atproto/spaces';
import { type Core, ForbiddenError } from '../core';
import { parseJson } from '../db';
import type { ManagerSpaces } from './manager-spaces';
import type { PerformerService } from './performer-registry';
import type { ProfileService } from './profiles';
import { hasCapability, type LiveSpace, type SharedSpaces } from './shared-spaces';
import { ensureRootSpace } from './space-members';

/** What managing a performer's press kits takes. */
const MANAGES: Capability = 'presskits.manage';

/**
 * Who a press kit belongs to, and who manages it: a DJ under their own name, with the people in their space who hold
 * presskits.manage. Pages read a team from the index; every change checks it again with {@link assertActs}, which
 * reads the root's repo.
 */
export class PerformerTeams {
	constructor(
		private readonly core: Core,
		private readonly performers: PerformerService,
		private readonly sharedSpaces: SharedSpaces,
		private readonly profiles: Pick<ProfileService, 'get'>,
		/** Keeps a performer's press kit spaces and booking threads in step with its people. */
		readonly managerSpaces: ManagerSpaces
	) {}

	/** The team of the DJ `uri` names, or null when it names no DJ. */
	async byUri(uri: string): Promise<PerformerTeam | null> {
		const ref = parsePerformerUri(this.core.rootDid, uri);

		return ref?.kind === 'dj' ? this.forDj(ref.did) : null;
	}

	/** A DJ's team, from the index: them, and the people in their space who hold presskits.manage, hidden ones too. */
	async forDj(did: string): Promise<PerformerTeam> {
		const [account, profile, own] = await Promise.all([
			this.core.accounts.view(did),
			this.profiles.get(did),
			this.performers.forDj(did)
		]);

		const managers = own ? await this.managersIn(own.space) : [];

		return {
			ref: { kind: 'dj', did },
			uri: performerUri(this.core.rootDid, { kind: 'dj', did }),
			kind: 'dj',
			name: profile ? stageName(profile.record) : accountLabel(account),
			href: profileHref(account),
			avatarUrl: profile?.avatarUrl ?? null,
			key: own?.skey ?? null,
			draftSpace: own ? backstageSpace(this.core.rootDid, own.skey) : null,
			managers: [...new Set([did, ...managers])],
			mixes: profile?.record.performer?.mixes ?? []
		};
	}

	/**
	 * The DJs whose press kits `did` manages, from the index: themself first, then each DJ whose space gives them
	 * presskits.manage, hidden there or not, in the order they joined.
	 */
	async managedBy(did: string): Promise<PerformerTeam[]> {
		const rows = await this.core.db
			.selectFrom('spacePerson')
			.innerJoin('performer', 'performer.spaceUri', 'spacePerson.spaceUri')
			.select(['performer.did', 'spacePerson.capabilities'])
			.where('performer.kind', '=', 'dj')
			.where('spacePerson.did', '=', did)
			.orderBy('spacePerson.createdAt')
			.execute();

		const others = rows.flatMap((row) =>
			row.did &&
			row.did !== did &&
			capabilitiesIn('performer', parseJson<string[]>(row.capabilities, [])).includes(MANAGES)
				? [row.did]
				: []
		);

		return Promise.all([did, ...others].map((dj) => this.forDj(dj)));
	}

	/**
	 * The team as it is now, when `actor` is in it with `capability`: the DJ, or the people in the performer's space who
	 * hold it there now, hidden ones too. Staff are refused like anyone else outside the team.
	 */
	async assertActs(actor: Viewer, team: PerformerTeam, capability: Capability): Promise<PerformerTeam> {
		const holders = await this.performers.holders(team.ref, capability, { hidden: true });

		if (!holders.includes(actor.did)) throw new ForbiddenError('Only their team can do that');

		const current = await this.byUri(team.uri);

		if (!current) throw new ForbiddenError('Only their team can do that');

		return { ...current, managers: holders };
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
		const managers = [...new Set([performer.did, ...pressKits])];

		await this.ensureBackstage(skey, managers);
		await this.managerSpaces.sync(
			{ uri: performer.uri, skey },
			{ pressKits: managers, bookings: answerers.map((answerer) => answerer.did) }
		);
	}

	/**
	 * A DJ's backstage, which starts with their space so locallibrary can share sets into it before anyone saves a press
	 * kit draft. It starts with `managers` as its members, and ManagerSpaces keeps them in step after that.
	 */
	async ensureBackstage(skey: string, managers: string[]): Promise<string> {
		return ensureRootSpace(this.core, {
			spaceType: SPACE_TYPE.backstage,
			skey,
			policy: memberSpacePolicy(),
			members: managers,
			access: { read: true, write: true }
		});
	}

	/** The people in `space` who hold presskits.manage, in the order they joined, hidden or not. */
	private async managersIn(space: string): Promise<string[]> {
		const people = await this.core.db
			.selectFrom('spacePerson')
			.select(['did', 'capabilities'])
			.where('spaceUri', '=', space)
			.orderBy('createdAt')
			.execute();

		return people.flatMap((person) =>
			capabilitiesIn('performer', parseJson<string[]>(person.capabilities, [])).includes(MANAGES) ? [person.did] : []
		);
	}
}
