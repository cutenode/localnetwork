import { type Selectable, type SelectQueryBuilder, type SqlBool, sql } from 'kysely';
import type { Capability } from '#lib/capabilities.ts';
import { accountLabel, profileHref } from '#lib/format.ts';
import { parsePerformerUri, performerUri } from '#lib/server/performer-uri.ts';
import type { ActSubject, PerformerLink, PerformerRecord, PerformerRef, ProjectView } from '#lib/types.ts';
import { sharedSpace } from '../atproto/spaces';
import type { Core } from '../core';
import { parseJson } from '../db';
import type { Database, PerformerTable } from '../db/schema';
import type { DjListings } from './dj-listings';
import { ACT_TYPE, DJ_TYPE } from './performer-index';
import type { ProfileService } from './profiles';
import type { ProjectService } from './projects';
import { hasCapability, type LiveSpace, type SharedSpaces } from './shared-spaces';

type PerformerQuery = SelectQueryBuilder<Database, 'performer', Selectable<PerformerTable>>;

/**
 * A performer as the site reads it: an act or a DJ from its space, or a project that hasn't become an act yet, which
 * callers move off one at a time.
 */
export type PerformerView =
	| { kind: 'act'; uri: string; space: string; skey: string; act: ActSubject; formerly: string[]; cid: string }
	| { kind: 'dj'; uri: string; space: string; skey: string; did: string; formerly: string[]; cid: string }
	| { kind: 'project'; uri: string; project: ProjectView };

/** Who answers a performer's inquiries, with their side of the thread: the DJ themself, or the people who answer for them. */
export type Answerer = { did: string; role: 'performer' | 'manager' };

/** The people in a live performer space who hold `capability`, hidden ones only when asked for. */
const holding = (live: LiveSpace, capability: Capability, hidden: boolean) =>
	[...live.people.values()].filter(
		(person) => (hidden || !person.hidden) && hasCapability(live.kind, person, capability)
	);

/**
 * Performers by what names them, and who can act for them. Acts and DJs come from the index of their spaces; a
 * project, from ProjectService, with every manager holding every capability.
 */
export class PerformerService {
	constructor(
		private readonly core: Core,
		private readonly sharedSpaces: SharedSpaces,
		private readonly projects: ProjectService,
		private readonly profiles: Pick<ProfileService, 'many'>,
		private readonly listings: Pick<DjListings, 'dids'>
	) {}

	async byUri(uri: string): Promise<PerformerView | null> {
		const ref = parsePerformerUri(this.core.rootDid, uri);

		return ref && this.byRef(ref);
	}

	/** An act or a DJ's own space, or a project. An unclaimed DJ has no space, so it's never one. */
	async byRef(ref: PerformerRef): Promise<PerformerView | null> {
		switch (ref.kind) {
			case 'act':
				return this.byKey(ref.skey);
			case 'dj':
				return this.forDj(ref.did);
			// An unclaimed DJ has no space or people; UnclaimedDjs reads it.
			case 'unclaimed':
				return null;
			case 'project': {
				const uri = performerUri(this.core.rootDid, ref);
				const project = await this.projects.byUri(uri);

				return project && { kind: 'project', uri, project };
			}
		}
	}

	/** An act or a DJ by its space's key. */
	async byKey(skey: string): Promise<PerformerView | null> {
		return this.first((query) => query.where('skey', '=', skey));
	}

	/** The space a DJ keeps their backstage and managers in, once they have one. */
	async forDj(did: string): Promise<Extract<PerformerView, { kind: 'dj' }> | null> {
		const found = await this.first((query) => query.where('kind', '=', 'dj').where('did', '=', did));

		return found?.kind === 'dj' ? found : null;
	}

	/** The performer a project became, found by the project's URI in its `formerly`. */
	async aliases(projectUri: string): Promise<PerformerView | null> {
		return this.first((query) =>
			query.where(sql<SqlBool>`exists (select 1 from json_each(performer.formerly) where value = ${projectUri})`)
		);
	}

	/**
	 * The DIDs of the people who hold `capability` for the performer, as the root's repo has them now: a project's
	 * managers, or the people in an act's or DJ's space who hold it, with a DJ always holding it for themselves. Hidden
	 * people are left out unless `hidden` asks for them.
	 */
	async holders(ref: PerformerRef, capability: Capability, options: { hidden?: boolean } = {}): Promise<string[]> {
		if (ref.kind === 'project') {
			const project = await this.projects.current(performerUri(this.core.rootDid, ref));

			return project?.managers ?? [];
		}

		const own = ref.kind === 'dj' ? [ref.did] : [];
		const live = await this.live(ref);
		const holders = live ? holding(live, capability, options.hidden ?? false).map((person) => person.subject) : [];

		return [...new Set([...own, ...holders])];
	}

	/**
	 * Who an inquiry to the performer reaches, as the root's repo has it now: a DJ, with the people in their space who
	 * answer bookings. Hidden people are left out, since a thread shows who's in it. Nobody, for anyone but a DJ.
	 */
	async answerers(ref: PerformerRef): Promise<Answerer[]> {
		if (ref.kind !== 'dj') return [];
		const live = await this.live(ref);
		const answering = live ? holding(live, 'bookings.answer', false) : [];

		return [
			{ did: ref.did, role: 'performer' },
			...answering.flatMap((person): Answerer[] =>
				person.subject === ref.did ? [] : [{ did: person.subject, role: 'manager' }]
			)
		];
	}

	/**
	 * Everyone who performs here: the DJs staff list, every DJ with a space of their own, and everyone in a performer's
	 * space, hidden or not. The directory's records of them are the ones the site reads.
	 */
	async people(): Promise<string[]> {
		const [listed, djs, people] = await Promise.all([
			this.listings.dids(),
			this.core.db.selectFrom('performer').select('did').where('kind', '=', 'dj').execute(),
			this.core.db
				.selectFrom('spacePerson')
				.innerJoin('performer', 'performer.spaceUri', 'spacePerson.spaceUri')
				.select('spacePerson.did')
				.execute()
		]);

		return [...new Set([...listed, ...djs.flatMap((row) => row.did ?? []), ...people.map((row) => row.did)])];
	}

	/** Whether `did` performs here (see {@link people}). */
	async isPerformer(did: string): Promise<boolean> {
		return (await this.people()).includes(did);
	}

	/** How links name each DJ of `uris`, by URI, by their profile. */
	async links(uris: string[]): Promise<Map<string, PerformerLink>> {
		const dids = [...new Set(uris)].flatMap((uri) => {
			const ref = parsePerformerUri(this.core.rootDid, uri);

			return ref?.kind === 'dj' ? [ref.did] : [];
		});

		const [profiles, accounts] = await Promise.all([this.profiles.many(dids), this.core.accounts.views(dids)]);

		const links = dids.map((did): PerformerLink => {
			const account = accounts.get(did);
			const profile = profiles.get(did);

			return {
				uri: performerUri(this.core.rootDid, { kind: 'dj', did }),
				kind: 'dj',
				name: profile?.record.basics.name ?? accountLabel(account),
				href: profileHref(account),
				avatarUrl: profile?.avatarUrl ?? null
			};
		});

		return new Map(links.map((link) => [link.uri, link]));
	}

	/**
	 * The performers on offer in a picker, in order, each with the second line it shows (LOC-639) when another one there
	 * shares its name (case-insensitive), since names repeat: see {@link detail}. A name nobody else on offer has gets
	 * none, and neither does a performer with nothing to tell it apart.
	 */
	async withDetails<T extends Pick<PerformerLink, 'uri' | 'name'>>(offered: T[]): Promise<(T & { detail?: string })[]> {
		const names = new Map(offered.map(({ uri, name }) => [uri, name.toLowerCase()]));
		const counts = Map.groupBy(names.values(), (name) => name);

		return Promise.all(
			offered.map(async (performer) => {
				const isRepeated = counts.get(names.get(performer.uri)!)!.length > 1;
				const detail = isRepeated && (await this.detail(performer.uri));

				return detail ? { ...performer, detail } : performer;
			})
		);
	}

	/** What tells a DJ apart from others of the same name: their handle. Null for anyone else. */
	private async detail(uri: string): Promise<string | null> {
		const ref = parsePerformerUri(this.core.rootDid, uri);

		return ref?.kind === 'dj' ? accountLabel((await this.core.accounts.views([ref.did])).get(ref.did)) : null;
	}

	/** One performer's link, or null for one the site doesn't know. */
	async link(uri: string): Promise<PerformerLink | null> {
		return (await this.links([uri])).get(uri) ?? null;
	}

	/** An act's or DJ's space's people as the root's repo has them now, or null for a performer with no space. */
	private async live(ref: PerformerRef): Promise<LiveSpace | null> {
		const performer = await this.byRef(ref);

		return performer && performer.kind !== 'project'
			? this.sharedSpaces.live(sharedSpace(this.core.rootDid, 'performer', performer.skey))
			: null;
	}

	private async first(filter: (query: PerformerQuery) => PerformerQuery): Promise<PerformerView | null> {
		const row = await filter(this.core.db.selectFrom('performer').selectAll()).executeTakeFirst();

		return row ? this.toView(row) : null;
	}

	private toView(row: Selectable<PerformerTable>): PerformerView | null {
		const record = parseJson<PerformerRecord | null>(row.record, null);
		const formerly = parseJson<string[]>(row.formerly, []);
		const base = { space: row.spaceUri, skey: row.skey, formerly, cid: row.cid };
		const subject = record?.subject;

		if (subject?.$type === ACT_TYPE) {
			const { $type: _type, ...act } = subject;

			return { kind: 'act', uri: performerUri(this.core.rootDid, { kind: 'act', skey: row.skey }), act, ...base };
		}

		if (subject?.$type === DJ_TYPE)
			return {
				kind: 'dj',
				uri: performerUri(this.core.rootDid, { kind: 'dj', did: subject.did }),
				did: subject.did,
				...base
			};

		return null;
	}
}
