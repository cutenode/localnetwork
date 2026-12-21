import { TID } from '@atproto/common-web';
import type { z } from 'zod';
import {
	epkContentSchema,
	epkDecisionSchema,
	epkGrantSchema,
	epkRecordSchema,
	epkRequestSchema,
	followSchema
} from '#lib/epk-schema.ts';
import type { JsonObject } from '@atproto/lex-json';
import {
	type AccessRule,
	AUDIENCES,
	type Audience,
	type EpkAccessState,
	type EpkContent,
	type EpkDashboard,
	type EpkGrantView,
	type EpkPhoto,
	type EpkRecord,
	type EpkRequestView,
	type EpkView,
	grantVia,
	MAX_EPKS_PER_PERFORMER,
	readRule,
	ruleFor
} from '#lib/epk.ts';
import { writerLangs } from '#lib/locale.ts';
import { BSKY_FOLLOW, COLLECTION, EPK_CONTENT_KEY, SPACE_TYPE } from '#lib/nsid.ts';
import type { PerformerTeam, ProfileRecord, Viewer } from '#lib/types.ts';
import { isValidRecord, RecordValidationError, validateRecord } from '../atproto/lexicons';
import {
	listAllSpaceRecords,
	memberSpacePolicy,
	type RepoClient,
	type RepoWrite,
	type StoredRecord
} from '../atproto/repo-client';
import {
	epkRequestSpace,
	epkSpace,
	parsePublicRecordUri,
	parseSpaceRecordUri,
	parseSpaceUri,
	publicRecordUri,
	rkeyOf,
	spaceOfRecord,
	spaceRecordUri
} from '../atproto/spaces';
import { type Core, NotFoundError, UserError } from '../core';
import { nowIso } from '../db';
import type { EpkRequestRow } from '../db/schema';
import { EPK_PHOTO_MAX_BYTES } from '../forms/epk';
import type { DirectoryRecord } from '../happyview/client';
import type { IndexedRepo } from '../happyview/indexed';
import { KeyedLock } from '../keyed-lock';
import { parsePerformerUri } from '../performer-uri';
import { EpkDrafts } from './epk-drafts';
import { cidOf, toJson } from './epk-fields';
import { spaceWriter } from './own-repo';
import type { PerformerTeams } from './performer-teams';
import { actorRole } from './requests';
import { ensureRootSpace } from './space-members';

/** How long the lists of press kits are reused. */
const FRESH_MS = 60_000;

const FOLLOWS_FRESH_MS = 10 * 60_000;

/** How long HappyView gets to re-read someone's follows before the cached ones are dropped anyway. */
const FOLLOWS_REINDEX_MS = 60_000;

/** Pages of 100 follows read before giving up on finding someone; 5,000 follows. */
const FOLLOW_PAGES = 50;

/**
 * Whether a press kit's "people you follow" rule can differ from anyone's, the only case its performer's follows are
 * read in, and so the only performers whose follows HappyView keeps (happyview/dashboard/app.bsky.graph.follow.ts
 * checks the same).
 */
export const readsFollows = (record: Pick<EpkRecord, 'access'>) => record.access.following !== record.access.anyone;

export type PressKit = { epk: EpkView; owner: PerformerTeam };

/** A grant as its record holds it. */
export type GrantInput = { subject: string; via: 'auto' | 'approved' | 'invited'; request?: string; createdAt: string };

type EpkDecision = z.infer<typeof epkDecisionSchema>;

/** A decision and the write that puts it in the performer's request space. */
type DecisionWrite = { record: EpkDecision; write: RepoWrite };

const newestFirst = (a: EpkView, b: EpkView) =>
	(b.record.updatedAt ?? b.record.createdAt).localeCompare(a.record.updatedAt ?? a.record.createdAt);

/**
 * A grant's record key in its performer's request space: the press kit's key, then the subject's DID with every "%" as
 * "~". A record key can't hold a "%" and no DID holds a "~", so each press kit and subject gets a valid key of its own.
 */
export const grantKey = (kitRkey: string, subject: string): string => `${kitRkey}:${subject.replaceAll('%', '~')}`;

/** Deletes the record at `uri` in one of the root's spaces. */
export async function deleteAt(root: RepoClient, uri: string): Promise<void> {
	const { collection, rkey } = parseSpaceRecordUri(uri)!;
	await root.deleteSpaceRecord({ space: spaceOfRecord(uri)!, collection, rkey });
}

/** The press kit record a press kit's space belongs to: the one under the same key in the root's repo. */
function kitOfSpace(space: string): string {
	const { authority, skey } = parseSpaceUri(space)!;

	return publicRecordUri(authority, COLLECTION.epk, skey);
}

/**
 * Press kits, which belong to a performer: a DJ under their own name ({@link PerformerTeams}). The root
 * account holds each one: the public record in its repo and the rest in a space per press kit, whose readers are the
 * people who hold presskits.manage for the performer and the people granted access. Requests to see one, and the
 * root's grant records, go into a space per performer that only those people read, so nobody asking or let in sees
 * anyone else's. They change a press kit through drafts ({@link EpkDrafts}), and any of them answers requests and
 * grants access, which the root writes as a decision record, and a grant record plus a place in the press kit's space,
 * so answers and access are on the protocol, not in this app's database. Every press kit is read through HappyView
 * (happyview/src/lexicons/computer/localnetwork/epk.index.ts), strictly where a write or an access decision depends on
 * it, so a HappyView that's down fails those instead of reading as no press kit.
 */
export class EpkService {
	readonly drafts: EpkDrafts;

	private readonly lists = new Map<string, { at: number; value: EpkView[] }>();

	private readonly follows = new Map<string, { at: number; value: Set<string> }>();

	/** Requests being answered, by URI. */
	private readonly answering = new KeyedLock();

	constructor(
		private readonly core: Core,
		readonly teams: PerformerTeams,
		/**
		 * Where press kits and their people's Bluesky follows are read (happyview/src/lexicons/computer/localnetwork/epk.index.ts
		 * and happyview/dashboard/app.bsky.graph.follow.ts), and their writes waited for.
		 */
		readonly indexed: IndexedRepo,
		private readonly resolveIdentifier: (identifier: string) => Promise<string>,
		private readonly now: () => number = Date.now
	) {
		this.drafts = new EpkDrafts(core, this, teams);
	}

	/** A performer's press kits for its pages, newest first. */
	async forTeam(team: PerformerTeam): Promise<EpkView[]> {
		return (await this.kits(team)).slice(0, MAX_EPKS_PER_PERFORMER);
	}

	/**
	 * Every press kit the root holds for a performer, newest first. `strict` for a write that counts them: read fresh,
	 * and fail when HappyView can't answer.
	 */
	async kits(team: PerformerTeam, strict = false): Promise<EpkView[]> {
		return (await this.rootKits(strict)).filter((epk) => epk.record.performer === team.uri).sort(newestFirst);
	}

	/**
	 * A press kit of `team` by its key, for its pages and dashboard. Every change to one and every access decision
	 * starts here, so a HappyView that's down fails this rather than reading as a press kit that isn't there.
	 */
	async get(team: PerformerTeam, rkey: string): Promise<PressKit | null> {
		if (!TID.is(rkey)) return null;
		const epk = await this.rootKit(rkey);

		return epk?.record.performer === team.uri ? { epk, owner: team } : null;
	}

	/**
	 * A press kit by its key with the performer it names, for a page that only has the key, or null when it names none.
	 */
	async byKey(rkey: string): Promise<PressKit | null> {
		const epk = TID.is(rkey) ? await this.rootKit(rkey) : null;
		const owner = epk && (await this.teams.byUri(epk.record.performer));

		return epk && owner ? { epk, owner } : null;
	}

	/**
	 * A performer's press kits for its dashboard, each with its people's drafts of it, plus the drafts of press kits that
	 * aren't published (new ones, or ones deleted since the draft started).
	 */
	async dashboard(team: PerformerTeam): Promise<EpkDashboard> {
		const kits = await this.kits(team);
		const drafts = await this.drafts.list(team, kits);

		// A draft of a new press kit belongs to none until it's published, whatever key it has.
		const of = (epk: EpkView) => drafts.filter((draft) => draft.status !== 'new' && draft.rkey === epk.rkey);

		return {
			kits: kits.map((epk) => ({ epk, drafts: of(epk) })),
			drafts: drafts.filter((draft) => !kits.some((epk) => of(epk).includes(draft)))
		};
	}

	/** The private part, read with the root account's membership. */
	async content(epk: EpkView): Promise<EpkContent | null> {
		let stored: StoredRecord | null;

		try {
			stored = await this.core.spaceReader.get({
				space: epk.space,
				repo: epk.did,
				collection: COLLECTION.epkContent,
				rkey: EPK_CONTENT_KEY
			});
		} catch (error) {
			// The reader refuses a record nested too deep to check its MAC.
			if (!(error instanceof RecordValidationError)) throw error;
			this.core.logger.warn('press kit content does not validate', { space: epk.space, err: error });

			return null;
		}

		if (!stored) return null;

		const content = this.parse(COLLECTION.epkContent, epkContentSchema, stored.value);

		if (!content) this.core.logger.warn('press kit content does not validate', { space: epk.space });

		return content;
	}

	/**
	 * One of a press kit's photos: a public one for anyone, a private one only `withPrivate`. Null for a photo it
	 * doesn't hold, or one the caller can't see.
	 */
	async photo(
		epk: EpkView,
		cid: string,
		withPrivate: boolean
	): Promise<{ bytes: Uint8Array; mimeType: string; isPublic: boolean } | null> {
		if (epk.record.photos?.some((photo) => cidOf(photo) === cid)) {
			const blob = await this.core.fetchBlob?.(epk.did, cid, EPK_PHOTO_MAX_BYTES);

			return blob ? { ...blob, isPublic: true } : null;
		}

		if (!withPrivate || !(await this.content(epk))?.photos?.some((photo) => cidOf(photo) === cid)) return null;
		const blob = await this.core.fetchSpaceBlob?.(epk.space, epk.did, cid);

		return blob ? { ...blob, isPublic: false } : null;
	}

	/** Where `viewer` stands with the private part. Everyone who manages the performer's press kits sees all of it. */
	async accessState(kit: PressKit, viewer: Viewer | null): Promise<EpkAccessState> {
		const { epk, owner } = kit;

		if (!viewer) {
			const best = ruleFor(epk.record.access, AUDIENCES);

			return best === 'none' ? { kind: 'closed' } : { kind: 'signedOut', rule: best };
		}

		if (owner.managers.includes(viewer.did)) return { kind: 'manager' };
		const grant = await this.grantRow(epk.space, viewer.did);

		if (grant) return { kind: 'granted', since: grant.createdAt };

		const latest = await this.core.db
			.selectFrom('epkRequest')
			.select(['status', 'createdAt', 'rule'])
			.where('epkUri', '=', epk.uri)
			.where('requesterDid', '=', viewer.did)
			.orderBy('createdAt', 'desc')
			.executeTakeFirst();

		if (latest?.status === 'pending')
			return { kind: 'pending', since: latest.createdAt, approved: latest.rule === 'auto' };

		if (latest?.status === 'declined') return { kind: 'declined' };

		// A DJ whose space the index doesn't have yet has nowhere to take requests.
		if (!owner.key) return { kind: 'closed' };
		const rule = await this.ruleForViewer(kit, viewer.did);

		return rule === 'none' ? { kind: 'closed' } : { kind: 'canAsk', rule };
	}

	/**
	 * Which audiences `did` is in for this press kit. Everyone signed in is in `anyone`; promoters are profiles with the
	 * promoter section on.
	 */
	async audiences(kit: PressKit, did: string): Promise<Set<Audience>> {
		const audiences = new Set<Audience>(['anyone']);

		const [profile, booked] = await Promise.all([
			this.indexed.getRecord(did, COLLECTION.profile, 'self', { strict: true }),
			this.core.db
				.selectFrom('bookingThread')
				.select('spaceUri')
				.where('promoterDid', '=', did)
				.where('performerUri', '=', kit.owner.uri)
				.executeTakeFirst()
		]);

		const isPromoter =
			!!profile &&
			isValidRecord<ProfileRecord>(COLLECTION.profile, profile.value) &&
			profile.value.promoter !== undefined;

		if (isPromoter) audiences.add('promoters');

		if (booked) audiences.add('bookedWith');

		if (readsFollows(kit.epk.record) && (await this.anyFollows([kit.owner.ref.did], did))) audiences.add('following');

		return audiences;
	}

	async ruleForViewer(kit: PressKit, did: string): Promise<AccessRule> {
		return ruleFor(kit.epk.record.access, await this.audiences(kit, did));
	}

	/**
	 * Deletes a press kit: its space, which takes everyone's access with it, the requests the root wrote for people, its
	 * decisions and grants, then the public record.
	 */
	async remove(actor: Viewer, kit: PressKit): Promise<void> {
		await this.assertCanManage(actor, kit);
		const { epk } = kit;
		const root = await this.core.root();

		// The space goes first: a failure after it leaves the record, so deleting again finishes the job.
		if (await root.getSpace(epk.space)) await root.deleteSpace(epk.space);
		await this.dropRecords(kit);
		await root.deleteRecord({ collection: COLLECTION.epk, rkey: epk.rkey });
		await this.indexed.awaitWrite(root.did, COLLECTION.epk, epk.rkey, null);
		await this.forgetIndex(epk.space);
		this.forget();
		this.core.logger.info('deleted a press kit', { epk: epk.uri, actor: actor.did });
		await this.core.audit.record({
			actor: actor.did,
			actorRole: actorRole(actor),
			action: 'epk.delete',
			subject: epk.uri,
			subjectKind: 'epk',
			summary: `Deleted the press kit “${epk.record.title}” of ${kit.owner.name}`,
			details: { performer: kit.owner.uri }
		});
	}

	/**
	 * Asks for access. The request goes into the performer's request space, which only its press kit managers read, from
	 * the asker's own PDS (or the root's, on their behalf, when theirs can't write to spaces). When the rules approve it
	 * at once, the root writes the grant straight away.
	 */
	async request(actor: Viewer, kit: PressKit, input: { message?: string }): Promise<EpkAccessState> {
		const { epk } = kit;
		const state = await this.accessState(kit, actor);

		if (state.kind === 'manager' || state.kind === 'granted') return state;

		if (state.kind === 'pending') throw new UserError('You already asked; the managers will see it');

		if (state.kind === 'declined') throw new UserError("The managers didn't share this press kit with you");

		if (state.kind !== 'canAsk') throw new UserError("This press kit isn't taking requests");
		const message = input.message?.trim();
		const createdAt = nowIso();
		const draft: JsonObject = { epk: epk.uri, createdAt };

		if (message) Object.assign(draft, { message, langs: writerLangs() });

		const space = await this.ensureRequestSpace(kit.owner);
		const { client, onBehalf } = await spaceWriter(this.core, actor);

		if (onBehalf) draft.onBehalfOf = actor.did;
		const record = validateRecord(COLLECTION.epkRequest, draft);
		const ref = await client.createSpaceRecord({ space, collection: COLLECTION.epkRequest, record });

		await this.saveRequest({
			uri: ref.uri,
			space,
			epk: epk.uri,
			requester: actor.did,
			message: message ?? null,
			rule: state.rule,
			createdAt
		});
		await this.core.audit.record(
			{
				actor: actor.did,
				actorRole: actorRole(actor),
				action: 'epk.request',
				subject: ref.uri,
				subjectKind: 'epk',
				summary: `Asked to see the press kit “${epk.record.title}”`,
				details: { epk: epk.uri, rule: state.rule, onBehalf }
			},
			{ actorClient: onBehalf ? null : client }
		);

		if (state.rule === 'auto') await this.grant(kit, { subject: actor.did, via: 'auto', request: ref.uri }, null);

		return this.accessState(kit, actor);
	}

	/**
	 * Someone who manages the performer's press kits approves or declines a request. Two managers answering at once
	 * would both find it pending, so each request is answered one at a time, reading it again once its turn comes.
	 */
	async decide(actor: Viewer, kit: PressKit, requestUri: string, outcome: 'approve' | 'decline'): Promise<void> {
		await this.assertCanManage(actor, kit);
		const { epk } = kit;

		await this.answering.run(requestUri, async () => {
			const row = await this.core.db
				.selectFrom('epkRequest')
				.selectAll()
				.where('uri', '=', requestUri)
				.where('epkUri', '=', epk.uri)
				.executeTakeFirst();

			if (!row) throw new NotFoundError('That request does not exist');

			if (row.status !== 'pending') throw new UserError('That request has already been answered');

			if (outcome === 'approve') {
				await this.grant(kit, { subject: row.requesterDid, via: 'approved', request: row.uri }, actor);

				return;
			}

			const space = await this.ensureRequestSpace(kit.owner);
			const decision = this.decision(kit, row, 'declined', actor.did);
			await (await this.core.root()).applySpaceWrites(space, [decision.write]);
			await this.saveDecision(space, decision.record);
			await this.core.audit.record({
				actor: actor.did,
				actorRole: actorRole(actor),
				action: 'epk.decline',
				subject: row.uri,
				subjectKind: 'epk',
				summary: `Declined a request to see the press kit “${epk.record.title}”`
			});
		});
	}

	/** Someone who manages the performer's press kits gives someone access without a request. */
	async invite(actor: Viewer, kit: PressKit, identifier: string): Promise<void> {
		await this.assertCanManage(actor, kit);
		let did: string;

		try {
			did = await this.resolveIdentifier(identifier);
		} catch {
			throw new UserError(`Couldn't find @${identifier.trim().replace(/^@/, '')}`);
		}

		if (kit.owner.managers.includes(did))
			throw new UserError('They manage these press kits, so they already see all of it');
		await this.grant(kit, { subject: did, via: 'invited' }, actor);
	}

	/**
	 * Someone who manages the performer's press kits takes someone's access away: their place in the press kit's space, and the grant
	 * record, wherever it is.
	 */
	async revoke(actor: Viewer, kit: PressKit, subject: string): Promise<void> {
		await this.assertCanManage(actor, kit);
		const { epk } = kit;
		const root = await this.core.root();

		await this.teams.managerSpaces.granting(kit.owner.uri, async () => {
			await root.removeMember({ space: epk.space, did: subject });
			const grant = await this.grantRow(epk.space, subject);

			if (grant) await deleteAt(root, grant.uri);

			await this.core.db
				.deleteFrom('epkGrant')
				.where('spaceUri', '=', epk.space)
				.where('subjectDid', '=', subject)
				.execute();
		});
		await this.core.audit.record({
			actor: actor.did,
			actorRole: actorRole(actor),
			action: 'epk.revoke',
			subject: epk.uri,
			subjectKind: 'epk',
			summary: `Removed someone's access to the press kit “${epk.record.title}”`,
			details: { subject }
		});
	}

	/** Who's waiting to hear about one of `team`'s press kits, oldest first. */
	async waiting(team: PerformerTeam) {
		const kits = new Map((await this.kits(team)).map((epk) => [epk.uri, epk]));

		if (!kits.size) return [];

		const rows = await this.core.db
			.selectFrom('epkRequest')
			.selectAll()
			.where('epkUri', 'in', [...kits.keys()])
			.where('status', '=', 'pending')
			.orderBy('createdAt')
			.execute();

		const accounts = await this.core.accounts.views(rows.map((row) => row.requesterDid));

		// Every row names one of `kits`, which the query asked for.
		return rows.map((row) => ({
			owner: team,
			epk: kits.get(row.epkUri)!,
			requester: accounts.get(row.requesterDid),
			createdAt: row.createdAt
		}));
	}

	async requests(epk: EpkView): Promise<EpkRequestView[]> {
		const rows = await this.core.db
			.selectFrom('epkRequest')
			.selectAll()
			.where('epkUri', '=', epk.uri)
			.where('status', 'in', ['pending', 'declined'])
			.orderBy('createdAt', 'desc')
			.execute();

		const accounts = await this.core.accounts.views(rows.map((row) => row.requesterDid));

		return rows.map((row) => ({
			uri: row.uri,
			requester: accounts.get(row.requesterDid),
			message: row.message,
			status: row.status,
			rule: readRule(row.rule),
			createdAt: row.createdAt,
			decidedAt: row.decidedAt
		}));
	}

	async grants(epk: EpkView): Promise<EpkGrantView[]> {
		const rows = await this.core.db
			.selectFrom('epkGrant')
			.selectAll()
			.where('spaceUri', '=', epk.space)
			.orderBy('createdAt', 'desc')
			.execute();

		const accounts = await this.core.accounts.views(rows.map((row) => row.subjectDid));

		return rows.map((row) => ({
			subject: accounts.get(row.subjectDid),
			via: grantVia(row.via),
			createdAt: row.createdAt
		}));
	}

	/** Indexes a request synced from a performer's request space, written outside this app. */
	async indexRequest(input: { space: string; uri: string; repoDid: string; value: JsonObject }): Promise<void> {
		const request = epkRequestSchema.safeParse(input.value);

		if (!request.success) return;
		const requester = input.repoDid === this.core.rootDid ? request.data.onBehalfOf : input.repoDid;

		if (!requester) return;
		const kit = await this.requestedKit(input.space, request.data.epk);

		if (!kit || kit.owner.managers.includes(requester)) return;

		const granted = await this.grantRow(kit.epk.space, requester);

		// Someone declined can't ask to see the press kit again, wherever they write the request.
		const declined = await this.core.db
			.selectFrom('epkRequest')
			.select('decidedAt')
			.where('epkUri', '=', kit.epk.uri)
			.where('requesterDid', '=', requester)
			.where('status', '=', 'declined')
			.executeTakeFirst();

		await this.saveRequest({
			uri: input.uri,
			space: input.space,
			epk: kit.epk.uri,
			requester,
			message: request.data.message ?? null,
			rule: await this.ruleForViewer(kit, requester),
			createdAt: request.data.createdAt,
			status: granted ? 'approved' : declined ? 'declined' : 'pending',
			decidedAt: granted ? null : (declined?.decidedAt ?? null)
		});
	}

	/**
	 * Indexes a grant synced from a performer's request space, for the root press kit it names when that's one of the
	 * performer's. Only the root grants.
	 */
	async indexGrant(input: { space: string; uri: string; repoDid: string; value: JsonObject }): Promise<void> {
		const grant = epkGrantSchema.safeParse(input.value);

		if (input.repoDid !== this.core.rootDid || !grant.success) return;
		const { subject, epk, via, request, createdAt } = grant.data;
		const kit = epk ? await this.requestedKit(input.space, epk) : null;

		if (kit) await this.saveGrant(kit.epk.space, subject, input.uri, via, request, createdAt);
	}

	/**
	 * Indexes the root's decision synced from a performer's request space, for one of that performer's press kits. Only the
	 * root's count; the projection checks who wrote it.
	 */
	async indexDecision(input: { space: string; value: JsonObject }): Promise<void> {
		const decision = epkDecisionSchema.safeParse(input.value);

		if (!decision.success) {
			this.core.logger.warn('ignoring a press kit decision this app does not read', {
				space: input.space,
				outcome: input.value.outcome
			});

			return;
		}

		if (!(await this.requestedKit(input.space, decision.data.epk))) return;
		await this.saveDecision(input.space, decision.data);
	}

	async unindexGrant(uri: string): Promise<void> {
		await this.core.db.deleteFrom('epkGrant').where('uri', '=', uri).execute();
	}

	async unindexRequest(uri: string): Promise<void> {
		await this.core.db
			.updateTable('epkRequest')
			.set({ status: 'withdrawn' })
			.where('uri', '=', uri)
			.where('status', '=', 'pending')
			.execute();
	}

	/** A press kit the root holds, by its key, as HappyView serves it; a HappyView that's down fails this. */
	async rootKit(rkey: string): Promise<EpkView | null> {
		const stored = await this.indexed.getRecord(this.core.rootDid, COLLECTION.epk, rkey, { strict: true });

		return stored && this.view(this.core.rootDid, stored);
	}

	/**
	 * A press kit's space under the root, created the first time with its performer's press kit managers as readers.
	 * After that, ManagerSpaces keeps them in step with the performer, and grants add the rest. Only the root writes to it.
	 */
	ensureKitSpace(rkey: string, managers: string[]): Promise<string> {
		return ensureRootSpace(this.core, {
			spaceType: SPACE_TYPE.epk,
			skey: rkey,
			policy: memberSpacePolicy(),
			members: managers,
			access: { read: true, write: false }
		});
	}

	/**
	 * Where people ask to see the performer's press kits, and the root keeps its grants: a space under the root, under
	 * the performer space's key, that anyone signed in can write a request into, created the first time with its press
	 * kit managers as its only readers. The people granted a press kit are members of that press kit's space, never this
	 * one, so they can't read each other's requests or grants.
	 */
	async ensureRequestSpace(team: PerformerTeam): Promise<string> {
		// A DJ has a key once the index has their own space, which their first draft starts.
		if (!team.key) throw new UserError("This press kit isn't taking requests right now");

		return ensureRootSpace(this.core, {
			spaceType: SPACE_TYPE.epkRequests,
			skey: team.key,
			policy: memberSpacePolicy({ publicWrite: true }),
			members: team.managers,
			access: { read: true, write: false }
		});
	}

	/**
	 * Writes a grant to a root press kit as the root: the record in the performer's request space, where only its press
	 * kit managers see who else is let in, together with the `decision` it answers, so a host that refuses either writes
	 * neither. Then the subject joins the press kit's space as a reader. This app reads access from the grant, so a
	 * failure there leaves them let in, and ManagerSpaces adds them to the space on its next sync.
	 */
	async writeGrant(
		team: PerformerTeam,
		epk: Pick<EpkView, 'uri' | 'rkey' | 'space'>,
		grant: GrantInput,
		decision?: DecisionWrite
	): Promise<void> {
		const root = await this.core.root();
		const space = await this.ensureRequestSpace(team);
		const at = { collection: COLLECTION.epkGrant, rkey: grantKey(epk.rkey, grant.subject) };

		await this.teams.managerSpaces.granting(team.uri, async () => {
			const existing = await root.getSpaceRecord({ space, repo: root.did, ...at });

			const write: RepoWrite = {
				action: existing ? 'update' : 'create',
				...at,
				record: validateRecord(COLLECTION.epkGrant, toJson({ ...grant, epk: epk.uri }))
			};

			await root.applySpaceWrites(space, decision ? [decision.write, write] : [write]);

			if (decision) await this.saveDecision(space, decision.record);
			const uri = spaceRecordUri(space, root.did, at.collection, at.rkey);
			await this.saveGrant(epk.space, grant.subject, uri, grant.via, grant.request, grant.createdAt);

			try {
				await root.putMember({ space: epk.space, did: grant.subject, read: true, write: false });
			} catch (error) {
				this.core.logger.warn("could not add someone let in to a press kit's space", {
					err: error,
					space: epk.space,
					did: grant.subject
				});
			}
		});
	}

	/**
	 * Uploads a photo to `to`'s repo from where it is now: `from.did`'s public repo, or their repo in `from.space`. A
	 * PDS only accepts a record whose blobs the writer holds, and uploading the same bytes gives the same CID.
	 */
	async copyPhoto(to: RepoClient, photo: EpkPhoto, from: { did: string; space?: string }): Promise<void> {
		const cid = cidOf(photo);

		const blob = from.space
			? await this.core.fetchSpaceBlob?.(from.space, from.did, cid)
			: await this.core.fetchBlob?.(from.did, cid, EPK_PHOTO_MAX_BYTES);

		if (!blob) throw new Error('This app has no way to download photos');
		await to.uploadBlob(blob.bytes, photo.image.mimeType);
	}

	async saveRequest(row: {
		uri: string;
		space: string;
		epk: string;
		requester: string;
		message: string | null;
		rule: string;
		createdAt: string;
		status?: 'pending' | 'approved' | 'declined';
		decidedAt?: string | null;
	}): Promise<void> {
		await this.core.db
			.insertInto('epkRequest')
			.values({
				uri: row.uri,
				spaceUri: row.space,
				epkUri: row.epk,
				requesterDid: row.requester,
				message: row.message,
				rule: row.rule,
				status: row.status ?? 'pending',
				createdAt: row.createdAt,
				decidedAt: row.decidedAt ?? null
			})
			// Only a row its decision made, before the request synced, takes what the request says.
			.onConflict((oc) =>
				oc
					.column('uri')
					.doUpdateSet({ message: row.message, createdAt: row.createdAt, deletedAt: null })
					.where('epkRequest.deletedAt', 'is not', null)
			)
			.execute();
	}

	/** Drops a deleted space's requests and grants from the index. */
	async forgetIndex(space: string): Promise<void> {
		await this.core.db.deleteFrom('epkGrant').where('spaceUri', '=', space).execute();
		await this.core.db.deleteFrom('epkRequest').where('epkUri', '=', kitOfSpace(space)).execute();
	}

	/**
	 * The people whose follows HappyView keeps: each DJ with a press kit that reads follows. Strict, since the re-read
	 * that lists them only counts as done once it had them all.
	 */
	async followReaders(): Promise<string[]> {
		const kits = await this.rootKits(true);
		const reading = [...new Set(kits.flatMap((epk) => (readsFollows(epk.record) ? [epk.record.performer] : [])))];
		const teams = await Promise.all(reading.map((uri) => this.teams.byUri(uri)));

		return [...new Set(teams.flatMap((team) => (team ? [team.ref.did] : [])))];
	}

	/**
	 * HappyView keeps someone's follows only while a press kit of their performer reads them, so when `published` is the
	 * first of `team`'s that does (`before` lists its press kits until then), it re-reads the follows they made before.
	 * Any cached until that's done may be missing those.
	 */
	async rereadFollows(team: PerformerTeam, before: EpkView[], published: Pick<EpkRecord, 'access'>): Promise<void> {
		if (!readsFollows(published) || before.some((epk) => readsFollows(epk.record))) return;

		const { did } = team.ref;
		void this.indexed.reindex(did, BSKY_FOLLOW, FOLLOWS_REINDEX_MS).then(() => this.follows.delete(did));
	}

	/** Drops the cached lists, after a write changed one. */
	forget(did = this.core.rootDid): void {
		this.lists.delete(did);
	}

	/** Gives someone access, by `actor` or, with none, by the press kit's own rules. */
	private async grant(kit: PressKit, grant: Omit<GrantInput, 'createdAt'>, actor: Viewer | null): Promise<void> {
		// Revoking deletes the grant, so the request's answer needs a record of its own. They're written together: a space
		// host that refuses it (before the decision lexicon is published there) leaves nobody let in and the request open to
		// approve again.
		const request = grant.request && { uri: grant.request, requesterDid: grant.subject };
		const decision = request ? this.decision(kit, request, 'approved', actor?.did ?? this.core.rootDid) : undefined;

		await this.writeGrant(kit.owner, kit.epk, { ...grant, createdAt: nowIso() }, decision);
		await this.core.audit.record({
			actor: actor?.did ?? this.core.rootDid,
			actorRole: actor ? actorRole(actor) : 'system',
			action: 'epk.grant',
			subject: kit.epk.uri,
			subjectKind: 'epk',
			summary: `${actor ? 'Gave' : 'Automatically gave'} someone access to the press kit “${kit.epk.record.title}”`,
			details: { subject: grant.subject, via: grant.via, request: grant.request },
			via: actor ? undefined : 'system'
		});
	}

	/**
	 * The root's record of a request's answer, for the performer's request space. `decidedBy` is the person who
	 * answered, or the root when the press kit's rules approved it.
	 */
	private decision(
		kit: PressKit,
		request: Pick<EpkRequestRow, 'uri' | 'requesterDid'>,
		outcome: EpkDecision['outcome'],
		decidedBy: string
	): DecisionWrite {
		const record: EpkDecision = {
			request: request.uri,
			requester: request.requesterDid,
			epk: kit.epk.uri,
			outcome,
			decidedBy,
			createdAt: nowIso()
		};

		return {
			record,
			write: {
				action: 'create',
				collection: COLLECTION.epkDecision,
				rkey: TID.nextStr(),
				record: validateRecord(COLLECTION.epkDecision, toJson(record))
			}
		};
	}

	/**
	 * Sets a request's answer. A decline also declines the asker's other requests for the press kit still waiting, so
	 * one written outside this app, or synced before the decision, can't reopen it. A decision synced
	 * before its request, or one that outlived it, makes the row, with `deletedAt` saying the request's record hasn't
	 * been seen until it syncs (saveRequest). So a re-sync keeps a decline, and with it the rule that the asker can't
	 * ask again, even when the asker deleted their request.
	 */
	private async saveDecision(space: string, decision: EpkDecision): Promise<void> {
		const answer = { status: decision.outcome, decidedAt: decision.createdAt };

		await this.core.db
			.insertInto('epkRequest')
			.values({
				uri: decision.request,
				spaceUri: space,
				epkUri: decision.epk,
				requesterDid: decision.requester,
				message: null,
				rule: 'none',
				...answer,
				createdAt: decision.createdAt,
				deletedAt: decision.createdAt
			})
			.onConflict((oc) => oc.column('uri').doUpdateSet(answer))
			.execute();

		// An approval answers only its own request, so one synced again can't answer a request made after a revoke.
		if (decision.outcome !== 'declined') return;
		await this.core.db
			.updateTable('epkRequest')
			.set(answer)
			.where('epkUri', '=', decision.epk)
			.where('requesterDid', '=', decision.requester)
			.where('status', '=', 'pending')
			.execute();
	}

	private async saveGrant(
		space: string,
		subject: string,
		uri: string,
		via: string,
		requestUri: string | undefined,
		createdAt: string
	): Promise<void> {
		const request = requestUri ?? null;

		await this.core.db
			.insertInto('epkGrant')
			.values({ spaceUri: space, subjectDid: subject, uri, via, requestUri: request, createdAt })
			.onConflict((oc) => oc.columns(['spaceUri', 'subjectDid']).doUpdateSet({ uri, via, requestUri: request }))
			.execute();
		await this.core.db
			.updateTable('epkRequest')
			.set({ status: 'approved', decidedAt: createdAt })
			.where('epkUri', '=', kitOfSpace(space))
			.where('requesterDid', '=', subject)
			.where('status', '=', 'pending')
			.execute();
	}

	private grantRow(space: string, did: string) {
		return this.core.db
			.selectFrom('epkGrant')
			.selectAll()
			.where('spaceUri', '=', space)
			.where('subjectDid', '=', did)
			.executeTakeFirst();
	}

	/**
	 * The press kit a record in `space`, a performer's request space, is about, or null when it can't be about it there:
	 * the root's press kit it names, when it's one of that performer's. A request space can sync before its performer's,
	 * so until that's indexed this throws, and the record's projection runs again later.
	 */
	private async requestedKit(space: string, epk: string): Promise<PressKit | null> {
		const ref = parseSpaceUri(space);
		const named = parsePublicRecordUri(epk);

		if (
			ref?.type !== SPACE_TYPE.epkRequests ||
			ref.authority !== this.core.rootDid ||
			named?.did !== this.core.rootDid ||
			named.collection !== COLLECTION.epk
		)
			return null;
		const kit = TID.is(named.rkey) ? await this.rootKit(named.rkey) : null;
		const performer = kit && parsePerformerUri(this.core.rootDid, kit.record.performer);

		if (!kit || performer?.kind !== 'dj') return null;
		const owner = await this.teams.byUri(kit.record.performer);

		if (owner?.key && owner.key !== ref.skey) return null;

		if (!owner?.key) throw new Error(`${kit.record.performer} isn't indexed yet`);

		return { epk: kit, owner };
	}

	/**
	 * Deletes the requests for the kit the root wrote on people's behalf, its decisions and its grants. Each row goes
	 * with its record, and the decisions are read from the root's repo, so a delete that stopped part way picks up where
	 * it left off. Deleting a record that's gone, with the press kit's space or before, does nothing.
	 */
	private async dropRecords({ epk, owner }: PressKit): Promise<void> {
		const root = await this.core.root();
		const { db } = this.core;
		const requests = await db.selectFrom('epkRequest').select('uri').where('epkUri', '=', epk.uri).execute();

		for (const { uri } of requests) {
			if (parseSpaceRecordUri(uri)?.author !== root.did) continue;
			await deleteAt(root, uri);
			await db.deleteFrom('epkRequest').where('uri', '=', uri).execute();
		}

		const grants = await db.selectFrom('epkGrant').select('uri').where('spaceUri', '=', epk.space).execute();

		for (const { uri } of grants) {
			await deleteAt(root, uri);
			await db.deleteFrom('epkGrant').where('uri', '=', uri).execute();
		}

		if (!owner.key) return;
		const space = epkRequestSpace(root.did, owner.key);

		if (!(await root.getSpace(space))) return;
		const decisions = await listAllSpaceRecords(root, { space, repo: root.did, collection: COLLECTION.epkDecision });

		for (const { rkey, value } of decisions) {
			if (value.epk !== epk.uri) continue;
			await root.deleteSpaceRecord({ space, collection: COLLECTION.epkDecision, rkey });
		}
	}

	private async assertCanManage(actor: Viewer, kit: PressKit): Promise<void> {
		await this.teams.assertActs(actor, kit.owner, 'presskits.manage');
	}

	/** Every press kit the root holds, for every performer. */
	private rootKits(strict: boolean): Promise<EpkView[]> {
		return this.listed(this.core.rootDid, strict);
	}

	/**
	 * An account's press kits as HappyView serves them, reused for a minute, except by a `strict` read, which reads them
	 * fresh and fails when HappyView can't answer.
	 */
	private async listed(did: string, strict: boolean): Promise<EpkView[]> {
		const cached = this.lists.get(did);

		if (!strict && cached && this.now() - cached.at < FRESH_MS) return cached.value;
		const records = await this.indexed.listAll(did, COLLECTION.epk, { strict });
		const value = records.flatMap((record) => this.view(did, record) ?? []);

		this.lists.set(did, { at: this.now(), value });

		return value;
	}

	/** A press kit record in `did`'s repo as a view, or null when it doesn't validate. */
	view(did: string, { uri, cid, value }: DirectoryRecord): EpkView | null {
		const rkey = rkeyOf(uri);
		const record = this.parse(COLLECTION.epk, epkRecordSchema, value);

		if (!record) {
			this.core.logger.debug('press kit record does not validate', { did, rkey });

			return null;
		}

		return {
			uri: `at://${did}/${COLLECTION.epk}/${rkey}`,
			did,
			rkey,
			cid,
			space: epkSpace(did, rkey),
			record
		};
	}

	/** A record checked against its lexicon, then read into its type; null when either fails. */
	private parse<T>(collection: string, schema: z.ZodType<T>, value: JsonObject): T | null {
		try {
			const parsed = schema.safeParse(validateRecord(collection, value));

			return parsed.success ? parsed.data : null;
		} catch {
			// validateRecord throws nothing but RecordValidationError (see isValidRecord).
			return null;
		}
	}

	/** Whether any of `people` follows `did` on Bluesky. */
	private async anyFollows(people: string[], did: string): Promise<boolean> {
		for (const person of people) if ((await this.followsOf(person)).has(did)) return true;

		return false;
	}

	/**
	 * Who `did` follows on Bluesky, from the follows HappyView keeps of theirs. A HappyView that's down fails this rather
	 * than caching that they follow no one.
	 */
	private async followsOf(did: string): Promise<Set<string>> {
		const cached = this.follows.get(did);

		if (cached && this.now() - cached.at < FOLLOWS_FRESH_MS) return cached.value;
		const records = await this.indexed.listAll(did, BSKY_FOLLOW, { strict: true, pages: FOLLOW_PAGES });
		const value = new Set(records.flatMap((record) => followSchema.safeParse(record.value).data?.subject ?? []));

		this.follows.set(did, { at: this.now(), value });

		return value;
	}
}
