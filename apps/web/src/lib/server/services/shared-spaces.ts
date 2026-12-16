import { AsyncLocalStorage } from 'node:async_hooks';
import { TID } from '@atproto/common-web';
import type { JsonObject } from '@atproto/lex-json';
import { z } from 'zod';
import {
	type Capability,
	capabilitiesFor,
	capabilitiesIn,
	CREATOR_ROLE,
	isRole,
	isWriter,
	type SpaceKind
} from '#lib/capabilities.ts';
import { writerLangs } from '#lib/locale.ts';
import { COLLECTION } from '#lib/nsid.ts';
import type { ActForm, BasicsSection, PerformerSection, SharedSpaceSummary, SpacePerson, Viewer } from '#lib/types.ts';
import { validateRecord } from '../atproto/lexicons';
import { memberSpacePolicy, type RepoWrite, type RootRepoClient } from '../atproto/repo-client';
import { parseSpaceUri, SHARED_SPACE_TYPES, sharedSpace, sharedSpaceKind, spaceRecordUri } from '../atproto/spaces';
import type { ActorRole, AuditAction, AuditChange } from '../audit/log';
import { type Core, ForbiddenError, NotFoundError, UserError } from '../core';
import { nowIso, parseJson } from '../db';
import type { Upload } from '../forms/sections';
import { editedLangs, sectionsText, withLangs } from '../langs';
import { authorOf, recordAttribution } from './attributions';
import type { ListingCause, ListingWriter } from './listings';
import { ACT_TYPE, DJ_TYPE, indexPerformer, PERFORMER_KEY, performerRecord } from './performer-index';
import type { ProfileService } from './profiles';
import { savedChanges } from './diff';
import { indexEvent, indexVenueApproval } from './event-index';
import { indexParty, PARTY_KEY } from './party-index';
import { indexVenue, VENUE_KEY } from './venue-index';
import { actorRole } from './requests';
import { reconcileMembers } from './space-members';
import { noting, type Written } from './written-records';

/** The one listing status record's key in each space. */
const LISTING_STATUS_KEY = 'self';

const personRecord = z.object({
	subject: z.string(),
	role: z.string(),
	capabilities: z.array(z.string()),
	hidden: z.boolean(),
	via: z.string(),
	addedBy: z.string().optional(),
	source: z.string().optional(),
	createdAt: z.string(),
	updatedAt: z.string()
});

export type PersonRecord = z.infer<typeof personRecord>;

export const inviteRecord = z.object({
	subject: z.string(),
	role: z.string(),
	capabilities: z.array(z.string()),
	invitedBy: z.string(),
	staff: z.boolean().optional(),
	message: z.string().optional(),
	createdAt: z.string(),
	expiresAt: z.string().optional()
});

export const inviteLinkRecord = z.object({
	tokenHash: z.string(),
	role: z.string(),
	capabilities: z.array(z.string()),
	createdBy: z.string(),
	staff: z.boolean().optional(),
	createdAt: z.string(),
	expiresAt: z.string().optional()
});

export const joinRequestRecord = z.object({
	subject: z.string(),
	message: z.string().optional(),
	hidden: z.boolean().optional(),
	createdAt: z.string()
});

const listingStatusRecord = z.object({
	listed: z.boolean(),
	createdBy: z.string(),
	createdAt: z.string(),
	decidedBy: z.string().optional(),
	decidedAt: z.string().optional(),
	request: z.string().optional()
});

type ListingStatusRecord = z.infer<typeof listingStatusRecord>;

/** Who made an invite or invite link, whether they made it as staff, and when it runs out. */
const offerMaker = z.object({
	invitedBy: z.string().optional(),
	createdBy: z.string().optional(),
	staff: z.boolean().optional(),
	expiresAt: z.string().optional()
});

/** An invite or invite link someone made that hasn't run out. */
export type OpenOffer = { collection: string; rkey: string; staff: boolean };

/**
 * How many offers one batch deletes. The alpha PDS takes at most 200 writes in an applyWrites
 * (MAX_WRITES in @atproto/pds dist/api/com/atproto/space/applyWrites.js), so this stays well under it.
 */
const OFFER_DELETE_BATCH = 100;

/** What making someone without the performer sections an act's member tells them, or whoever was adding them. */
const MEMBER_REFUSAL = {
	self: "Only DJs can be an act's members. Turn on I play out as a DJ in your profile first.",
	other: "Only DJs can be an act's members, and they haven't turned on I play out as a DJ in their profile."
};

export const isExpired = (expiresAt: string | null | undefined) => !!expiresAt && Date.parse(expiresAt) <= Date.now();

export type SharedSpaceView = { uri: string; kind: SpaceKind; listed: boolean; createdBy: string; createdAt: string };

/** A record in a shared space. A synced one has its `cid`, which `value` may no longer give (currentSpaceUris). */
type SpaceRecordChange = { space: string; collection: string; rkey: string; value: JsonObject; cid?: string };

/** What a change sees and does: the space's kind, and its people as the root's repo has them now, by DID. */
export type LiveSpace = { space: string; kind: SpaceKind; root: RootRepoClient; people: Map<string, PersonRecord> };

/**
 * A change in progress: its space, its people as they were before it, and the records it wrote that no attribution
 * names yet.
 */
type Changing = {
	live: LiveSpace;
	before: Map<string, PersonRecord>;
	written: Written[];
	cause?: ListingCause;
};

/** What starting an act takes: what kind of act it is, and who it is. */
export type ActInput = {
	form: ActForm;
	basics: Omit<BasicsSection, 'avatar'>;
	performer?: PerformerSection;
};

/**
 * What saving an act's page writes, what happens to its avatar, and the version of the page the form was opened on, so
 * a change made elsewhere since isn't overwritten.
 */
export type PageInput = {
	form: ActForm;
	basics: Omit<BasicsSection, 'avatar'>;
	performer: PerformerSection;
	avatar: { upload: Upload } | 'keep' | 'remove';
	swap: string;
};

export const STALE_PAGE = 'The page changed since you opened it. Reload to see the latest, then save again.';

/** The avatar a saved page keeps: none, the one it had, or a new upload the root now holds. */
export async function pageAvatar(
	root: RootRepoClient,
	avatar: PageInput['avatar'],
	current: BasicsSection['avatar']
): Promise<BasicsSection['avatar']> {
	if (avatar === 'remove') return undefined;

	if (avatar === 'keep') return current;

	return root.uploadBlob(avatar.upload.bytes, avatar.upload.mimeType);
}

export const hasCapability = (kind: SpaceKind, person: PersonRecord | undefined, capability: Capability) =>
	!!person && capabilitiesIn(kind, person.capabilities).includes(capability);

/**
 * Performers', parties' and venues' spaces under the root, and the people in them. The root writes every record in
 * them, after checking the person it writes for holds the capability the change needs; staff can make any change,
 * and the audit log notes their role. Each space's members follow its people: everyone reads, and those with a
 * capability that writes also write.
 *
 * Every record a change writes for a party or venue gets an attribution in its space (decision Q28a), naming whoever
 * the change's audit entry names, as staff when they made it as staff (Q9a) and hidden when they are. Changes go
 * through {@link change}, whose root notes what it writes, and {@link record}, which attributes it; a performer's space
 * gets none.
 */
export class SharedSpaces {
	/**
	 * One change at a time in each space, so a check like "someone can still manage its people" sees the change before
	 * it, and any other key a caller locks on (`locked`). The lock is in this process, which assumes one app instance,
	 * as the sync engine's space locks do.
	 */
	private readonly locks = new Map<string, Promise<void>>();

	/** The change running in this call's async context, so its audit entry can attribute what it wrote. */
	private readonly changing = new AsyncLocalStorage<Changing>();

	constructor(
		private readonly core: Core,
		private readonly listings: ListingWriter,
		private readonly profiles: Pick<ProfileService, 'get' | 'requireSection'>,
		/** Brings the spaces that follow a space's people (a performer's press kits and threads) in line after a change. */
		private readonly afterPeopleSync: (live: LiveSpace) => Promise<void> = async () => {}
	) {}

	/**
	 * Starts a space of `kind` with `actor` in it, in the role that gets every capability of its kind. `start.writes`
	 * go in the same batch as their person record, and `start.summary` replaces the audit entry's. With `start.joins`
	 * false the space starts with nobody in it, and with `start.listed` it's listed from the start.
	 */
	async create(
		actor: Viewer,
		kind: SpaceKind,
		start: { writes?: RepoWrite[]; summary?: string; joins?: boolean; listed?: boolean } = {}
	): Promise<string> {
		const { writes = [], summary = `Started a ${kind}`, joins = true, listed = false } = start;
		const root = await this.core.root();
		const skey = TID.nextStr();
		const space = sharedSpace(root.did, kind, skey);
		const now = nowIso();
		const role = CREATOR_ROLE[kind];

		if (joins) await this.assertMayHold(kind, actor.did, role, undefined, actor.did);

		const person: PersonRecord = {
			subject: actor.did,
			role,
			capabilities: capabilitiesFor(kind, role),
			hidden: false,
			via: 'created',
			createdAt: now,
			updatedAt: now
		};

		const status: ListingStatusRecord = { listed, createdBy: actor.did, createdAt: now };
		const people = new Map(joins ? [[actor.did, person]] : []);
		const written: Written[] = [];

		await root.createSpace({
			spaceType: SHARED_SPACE_TYPES[kind],
			skey,
			policy: memberSpacePolicy()
		});
		await noting(root, written).applySpaceWrites(space, [
			{
				action: 'create',
				collection: COLLECTION.listingStatus,
				rkey: LISTING_STATUS_KEY,
				record: validateRecord(COLLECTION.listingStatus, status)
			},
			...[...people.values()].map((record): RepoWrite => ({
				action: 'create',
				collection: COLLECTION.person,
				rkey: record.subject,
				record: validateRecord(COLLECTION.person, record)
			})),
			...writes
		]);
		await this.saveStatus(space, kind, status);

		for (const record of people.values()) await this.savePerson(space, kind, record);

		for (const write of writes)
			if (write.action !== 'delete')
				await this.index({ space, collection: write.collection, rkey: write.rkey, value: write.record });

		await this.syncPeople({ space, kind, root, people });

		if (listed) await this.listings.refresh(space, authorOf(actor, undefined, false));
		await this.core.watchSpace?.(space);
		this.core.logger.info('created a shared space', { space, kind });
		await this.record(actor, 'member', 'space.create', space, summary, joins ? { person: actor.did, role } : {});
		await this.attribute({ live: { space, kind, root, people }, before: new Map(), written }, actor, false);

		return space;
	}

	/** Starts an act with `actor` as its member, its page and their person record written together. */
	async createAct(actor: Viewer, input: ActInput): Promise<string> {
		const now = nowIso();

		const record = validateRecord(COLLECTION.performer, {
			subject: { $type: ACT_TYPE, form: input.form, basics: input.basics, performer: input.performer ?? {} },
			...withLangs(sectionsText(input.basics, input.performer), writerLangs()),
			createdAt: now,
			updatedAt: now
		});

		return this.create(actor, 'performer', {
			writes: [{ action: 'create', collection: COLLECTION.performer, rkey: PERFORMER_KEY, record }],
			summary: `Started ${input.basics.name}`
		});
	}

	/**
	 * Starts the space a DJ keeps under their own name, with them in it, or finds the one they have. Only the DJ can
	 * start theirs, once their profile has the performer section on, and one start per DJ runs at a time, so two can't
	 * both find none.
	 */
	async createDj(actor: Viewer, did: string): Promise<string> {
		if (actor.did !== did) throw new ForbiddenError('Only they can start their own space');

		return this.locked(`dj:${did}`, async () => {
			const taken = await this.core.db
				.selectFrom('performer')
				.select('spaceUri')
				.where('kind', '=', 'dj')
				.where('did', '=', did)
				.executeTakeFirst();

			if (taken) return taken.spaceUri;
			const profile = await this.profiles.get(did, { reread: true });

			if (!profile?.record.performer) throw new UserError('Turn on the performer section of your profile first');
			const now = nowIso();

			const record = validateRecord(COLLECTION.performer, {
				subject: { $type: DJ_TYPE, did },
				createdAt: now,
				updatedAt: now
			});

			return this.create(actor, 'performer', {
				writes: [{ action: 'create', collection: COLLECTION.performer, rkey: PERFORMER_KEY, record }],
				summary: 'Started their own space'
			});
		});
	}

	/** Saves an act's page. Needs page.edit. */
	async updatePage(actor: Viewer, space: string, input: PageInput): Promise<void> {
		await this.change(space, async (live) => {
			const actingAs = this.authorize(actor, live, 'page.edit');

			const stored = await live.root.getSpaceRecord({
				space,
				repo: live.root.did,
				collection: COLLECTION.performer,
				rkey: PERFORMER_KEY
			});

			const current = performerRecord(stored?.value);

			if (!stored || current?.subject.$type !== ACT_TYPE) throw new NotFoundError('That act does not exist');

			if (stored.cid !== input.swap) throw new UserError(STALE_PAGE, 409);

			const avatar = await pageAvatar(live.root, input.avatar, current.subject.basics.avatar);

			const { langs, ...kept } = current;
			const before = { text: sectionsText(current.subject.basics, current.subject.performer), langs };

			const record = validateRecord(COLLECTION.performer, {
				...kept,
				subject: {
					...current.subject,
					form: input.form,
					basics: avatar ? { ...input.basics, avatar } : input.basics,
					performer: input.performer
				},
				...editedLangs(sectionsText(input.basics, input.performer), before, writerLangs()),
				updatedAt: nowIso()
			});

			await live.root.putSpaceRecord({ space, collection: COLLECTION.performer, rkey: PERFORMER_KEY, record });
			await this.index({ space, collection: COLLECTION.performer, rkey: PERFORMER_KEY, value: record });
			await this.record(
				actor,
				actingAs,
				'page.update',
				space,
				`Updated ${input.basics.name}'s page`,
				{ page: 'act' },
				savedChanges(current, record)
			);
		});
	}

	async get(space: string): Promise<SharedSpaceView | null> {
		const row = await this.core.db
			.selectFrom('sharedSpace')
			.selectAll()
			.where('spaceUri', '=', space)
			.executeTakeFirst();

		return row
			? {
					uri: row.spaceUri,
					kind: row.kind,
					listed: row.listed === 1,
					createdBy: row.createdBy,
					createdAt: row.createdAt
				}
			: null;
	}

	/** Every shared space, newest first, for the staff console. */
	async list(): Promise<SharedSpaceSummary[]> {
		const rows = await this.core.db
			.selectFrom('sharedSpace')
			.leftJoin('spacePerson', 'spacePerson.spaceUri', 'sharedSpace.spaceUri')
			.select((eb) => [
				'sharedSpace.spaceUri',
				'sharedSpace.kind',
				'sharedSpace.listed',
				'sharedSpace.createdBy',
				'sharedSpace.createdAt',
				eb.fn.count<number>('spacePerson.did').as('people')
			])
			.groupBy('sharedSpace.spaceUri')
			.orderBy('sharedSpace.createdAt', 'desc')
			.execute();

		const accounts = await this.core.accounts.views(rows.map((row) => row.createdBy));

		return rows.map((row) => ({
			uri: row.spaceUri,
			kind: row.kind,
			// saveStatus only runs for a space index() or live() parsed, so every row's URI parses.
			skey: parseSpaceUri(row.spaceUri)!.skey,
			listed: row.listed === 1,
			people: Number(row.people),
			createdBy: accounts.get(row.createdBy),
			createdAt: row.createdAt
		}));
	}

	/** The space's people, oldest first. Someone hidden is left out unless `viewer` is in the space or staff. */
	async people(space: string, viewer: Viewer | null): Promise<SpacePerson[]> {
		const rows = await this.core.db
			.selectFrom('spacePerson')
			.selectAll()
			.where('spaceUri', '=', space)
			.orderBy('createdAt')
			.execute();

		const insider = !!viewer && (viewer.isStaff || rows.some((row) => row.did === viewer.did));
		const shown = rows.filter((row) => insider || row.hidden === 0);
		const accounts = await this.core.accounts.views(shown.map((row) => row.did));

		return shown.map((row) => ({
			did: row.did,
			handle: accounts.get(row.did).handle,
			role: row.role,
			capabilities: parseJson<Capability[]>(row.capabilities, []),
			hidden: row.hidden === 1,
			via: row.via,
			addedBy: row.addedBy,
			createdAt: row.createdAt,
			updatedAt: row.updatedAt
		}));
	}

	/**
	 * Staff add someone straight to the space, in one of its kind's roles. `claim` is the request they asked through,
	 * when staff are confirming a claim.
	 */
	async addPerson(
		actor: Viewer,
		space: string,
		input: { did: string; role: string; hidden?: boolean; claim?: string }
	): Promise<void> {
		if (!actor.isStaff) throw new ForbiddenError('Only staff can add people directly');

		// Staff (and a claim) add people who never signed in here, whom the audit entry names for good by the handle the
		// index has. It's learned before the space's lock is taken, so nothing else in the space waits on it.
		if (!(await this.core.accounts.get(input.did))?.handle) await this.core.accounts.learn([input.did]);

		await this.change(space, async (live) => {
			if (!isRole(live.kind, input.role)) throw new UserError(`A ${live.kind} has no ${input.role} role`);

			if (live.people.has(input.did)) throw new UserError("They're already in it");
			const now = nowIso();

			const person: PersonRecord = {
				subject: input.did,
				role: input.role,
				capabilities: capabilitiesFor(live.kind, input.role),
				hidden: input.hidden ?? false,
				via: input.claim ? 'claim' : 'staff',
				...(input.claim && { source: input.claim }),
				addedBy: actor.did,
				createdAt: now,
				updatedAt: now
			};

			await this.writePerson(live, person, actor.did);
			await this.record(actor, actorRole(actor), 'people.add', space, `Added ${await this.name(input.did)}`, {
				person: input.did,
				role: person.role,
				capabilities: person.capabilities,
				hidden: person.hidden
			});
		});
	}

	/**
	 * Changes someone's role, which gives them its capabilities, or their capabilities. Needs people.manage, and
	 * someone has to be left with it.
	 */
	async updatePerson(
		actor: Viewer,
		space: string,
		did: string,
		update: { role?: string; capabilities?: string[] }
	): Promise<void> {
		await this.change(space, async (live) => {
			const actingAs = this.authorize(actor, live, 'people.manage');
			const person = this.personIn(live, did);
			const { role } = update;

			if (role !== undefined && !isRole(live.kind, role)) throw new UserError(`A ${live.kind} has no ${role} role`);

			const capabilities = update.capabilities
				? capabilitiesIn(live.kind, update.capabilities)
				: role !== undefined
					? capabilitiesFor(live.kind, role)
					: person.capabilities;

			const next = role ?? person.role;
			const updated: PersonRecord = { ...person, role: next, capabilities, updatedAt: nowIso() };
			const unmanaged = this.checkManagers(actor, live, new Map(live.people).set(did, updated));

			const changes: AuditChange[] = [
				{ field: 'role', before: person.role, after: next },
				{ field: 'capabilities', before: person.capabilities.join(' '), after: capabilities.join(' ') }
			].filter((change) => change.before !== change.after);

			await this.writePerson(live, updated, actor.did);
			await this.record(
				actor,
				actingAs,
				'people.update',
				space,
				`Changed what ${await this.name(did)} can do`,
				{ person: did, role: next, capabilities, hidden: person.hidden, unmanaged },
				changes
			);
		});
	}

	/** Takes someone out of the space. Needs people.manage, and someone has to be left with it. */
	async removePerson(actor: Viewer, space: string, did: string): Promise<void> {
		await this.change(space, async (live) => {
			const actingAs = this.authorize(actor, live, 'people.manage');
			const person = this.personIn(live, did);
			const unmanaged = this.checkManagers(actor, live, this.without(live, did));

			await this.deletePerson(live, did);
			await this.record(actor, actingAs, 'people.remove', space, `Removed ${await this.name(did)}`, {
				person: did,
				role: person.role,
				capabilities: person.capabilities,
				hidden: person.hidden,
				unmanaged
			});
		});
	}

	/** `viewer` leaves the space, unless nobody else could manage its people then. */
	async leave(viewer: Viewer, space: string): Promise<void> {
		await this.change(space, async (live) => {
			const person = this.personIn(live, viewer.did);
			const unmanaged = this.checkManagers(viewer, live, this.without(live, viewer.did));

			await this.deletePerson(live, viewer.did);
			await this.record(viewer, unmanaged ? actorRole(viewer) : 'member', 'people.leave', space, 'Left', {
				person: viewer.did,
				role: person.role,
				capabilities: person.capabilities,
				hidden: person.hidden,
				unmanaged
			});
		});
	}

	/** Hides someone from everyone outside the space, or shows them again. Only they or staff can. */
	async setHidden(actor: Viewer, space: string, did: string, hidden: boolean): Promise<void> {
		if (actor.did !== did && !actor.isStaff) throw new ForbiddenError('Only they can change whether they show');

		await this.change(space, async (live) => {
			const person = this.personIn(live, did);

			if (person.hidden === hidden) return;
			await this.writePerson(live, { ...person, hidden, updatedAt: nowIso() }, actor.did);
			await this.record(
				actor,
				actor.did === did ? 'member' : actorRole(actor),
				'people.hide',
				space,
				hidden ? `Hid ${await this.name(did)}` : `Showed ${await this.name(did)}`,
				{ person: did, role: person.role, capabilities: person.capabilities, hidden }
			);
		});
	}

	/** Staff list the space in the directory, or take it out. */
	async setListed(actor: Viewer, space: string, listed: boolean): Promise<void> {
		if (!actor.isStaff) throw new ForbiddenError('Only staff can list it in the directory');

		await this.change(space, async (live) => {
			const stored = await live.root.getSpaceRecord({
				space,
				repo: live.root.did,
				collection: COLLECTION.listingStatus,
				rkey: LISTING_STATUS_KEY
			});

			const current = listingStatusRecord.safeParse(stored?.value);
			const now = nowIso();

			if (current.success && current.data.listed === listed) return;

			const status: ListingStatusRecord = {
				...(current.success ? current.data : { createdBy: actor.did, createdAt: now }),
				listed,
				decidedBy: actor.did,
				decidedAt: now
			};

			await live.root.putSpaceRecord({
				space,
				collection: COLLECTION.listingStatus,
				rkey: LISTING_STATUS_KEY,
				record: validateRecord(COLLECTION.listingStatus, status)
			});
			await this.saveStatus(space, live.kind, status);
			await this.record(
				actor,
				actorRole(actor),
				listed ? 'listing.list' : 'listing.unlist',
				space,
				listed ? 'Listed it in the directory' : 'Took it out of the directory',
				{}
			);
		});
	}

	/** Brings the space's member list in line with its people, as the root's repo has them now. */
	async syncMembers(space: string): Promise<void> {
		await this.change(space, async () => {});
	}

	/**
	 * Brings every shared space's member list in line with its people (run at startup and every hour), finishing a
	 * change whose member update failed part way.
	 */
	async reconcile(): Promise<void> {
		const root = await this.core.root();

		for (const type of Object.values(SHARED_SPACE_TYPES)) {
			let spaces: string[];

			try {
				spaces = await root.listSpaces(type);
			} catch (error) {
				this.core.logger.warn("could not list the root's shared spaces", { err: error, type });
				continue;
			}

			for (const space of spaces) {
				try {
					await this.syncMembers(space);
				} catch (error) {
					this.core.logger.warn("could not sync a shared space's members", { err: error, space });
				}
			}
		}
	}

	/**
	 * Indexes a record synced from a shared space, or one the root just wrote there. Callers check that the root wrote
	 * it, in a space under the root.
	 */
	async index(change: SpaceRecordChange): Promise<void> {
		const kind = sharedSpaceKind(parseSpaceUri(change.space)?.type ?? '');

		if (!kind) return;
		const indexed = await this.save(kind, change);

		if (!indexed)
			this.core.logger.warn('ignoring a shared space record this app cannot read', {
				space: change.space,
				collection: change.collection,
				rkey: change.rkey
			});
	}

	/** Saves a shared space's record to the index, or returns false when it isn't one this app reads. */
	private async save(kind: SpaceKind, { space, collection, rkey, value, cid }: SpaceRecordChange): Promise<boolean> {
		const { db } = this.core;

		switch (collection) {
			case COLLECTION.person: {
				const person = personRecord.safeParse(value);

				if (!person.success || person.data.subject !== rkey) return false;
				await this.savePerson(space, kind, person.data);

				return true;
			}

			case COLLECTION.invite: {
				const invite = inviteRecord.safeParse(value);

				if (!invite.success || invite.data.subject !== rkey) return false;
				const { role, capabilities, invitedBy, message, createdAt, expiresAt } = invite.data;

				const row = {
					role,
					capabilities: JSON.stringify(capabilitiesIn(kind, capabilities)),
					invitedBy,
					message: message ?? null,
					createdAt,
					expiresAt: expiresAt ?? null
				};

				await db
					.insertInto('spaceInvite')
					.values({ spaceUri: space, did: rkey, ...row })
					.onConflict((oc) => oc.columns(['spaceUri', 'did']).doUpdateSet(row))
					.execute();

				return true;
			}

			case COLLECTION.inviteLink: {
				const link = inviteLinkRecord.safeParse(value);

				if (!link.success) return false;
				const { tokenHash, role, capabilities, createdBy, createdAt, expiresAt } = link.data;

				const row = {
					tokenHash,
					role,
					capabilities: JSON.stringify(capabilitiesIn(kind, capabilities)),
					createdBy,
					createdAt,
					expiresAt: expiresAt ?? null
				};

				await db
					.insertInto('spaceInviteLink')
					.values({ spaceUri: space, rkey, ...row })
					.onConflict((oc) => oc.columns(['spaceUri', 'rkey']).doUpdateSet(row))
					.execute();

				return true;
			}

			case COLLECTION.joinRequest: {
				const request = joinRequestRecord.safeParse(value);

				if (!request.success || request.data.subject !== rkey) return false;
				const row = { message: request.data.message ?? null, createdAt: request.data.createdAt };

				await db
					.insertInto('spaceJoinRequest')
					.values({ spaceUri: space, did: rkey, ...row })
					.onConflict((oc) => oc.columns(['spaceUri', 'did']).doUpdateSet(row))
					.execute();

				return true;
			}

			case COLLECTION.listingStatus: {
				const status = listingStatusRecord.safeParse(value);

				if (!status.success || rkey !== LISTING_STATUS_KEY) return false;
				await this.saveStatus(space, kind, status.data);

				return true;
			}

			case COLLECTION.performer:
				return kind === 'performer' && rkey === PERFORMER_KEY && indexPerformer(db, space, value);

			case COLLECTION.venue:
				return kind === 'venue' && rkey === VENUE_KEY && indexVenue(db, space, value);

			case COLLECTION.venueApproval:
				return kind === 'venue' && indexVenueApproval(db, space, rkey, value);

			case COLLECTION.event:
				return (
					kind === 'party' &&
					indexEvent(db, space, rkey, spaceRecordUri(space, this.core.rootDid, COLLECTION.event, rkey), value, cid)
				);

			case COLLECTION.party:
				return kind === 'party' && rkey === PARTY_KEY && indexParty(db, space, value);

			default:
				return false;
		}
	}

	/** Drops a record deleted from a shared space from the index. */
	async unindex(change: Omit<SpaceRecordChange, 'value'>): Promise<void> {
		const { db } = this.core;
		const { space, collection, rkey } = change;

		if (collection === COLLECTION.person)
			await db.deleteFrom('spacePerson').where('spaceUri', '=', space).where('did', '=', rkey).execute();
		else if (collection === COLLECTION.invite)
			await db.deleteFrom('spaceInvite').where('spaceUri', '=', space).where('did', '=', rkey).execute();
		else if (collection === COLLECTION.inviteLink)
			await db.deleteFrom('spaceInviteLink').where('spaceUri', '=', space).where('rkey', '=', rkey).execute();
		else if (collection === COLLECTION.joinRequest)
			await db.deleteFrom('spaceJoinRequest').where('spaceUri', '=', space).where('did', '=', rkey).execute();
		else if (collection === COLLECTION.listingStatus && rkey === LISTING_STATUS_KEY)
			await db.deleteFrom('sharedSpace').where('spaceUri', '=', space).execute();
		else if (collection === COLLECTION.performer && rkey === PERFORMER_KEY)
			await db.deleteFrom('performer').where('spaceUri', '=', space).execute();
		else if (collection === COLLECTION.venue && rkey === VENUE_KEY)
			await db.deleteFrom('venue').where('spaceUri', '=', space).execute();
		else if (collection === COLLECTION.venueApproval)
			await db.deleteFrom('venueApproval').where('spaceUri', '=', space).where('rkey', '=', rkey).execute();
		else if (collection === COLLECTION.event)
			await db.deleteFrom('event').where('spaceUri', '=', space).where('rkey', '=', rkey).execute();
		else if (collection === COLLECTION.party && rkey === PARTY_KEY)
			await db.deleteFrom('party').where('spaceUri', '=', space).execute();
	}

	/** Forgets a space that's gone, and takes down its listing. */
	async forget(space: string): Promise<void> {
		for (const table of [
			'spacePerson',
			'spaceInvite',
			'spaceInviteLink',
			'spaceJoinRequest',
			'performer',
			'venue',
			'venueApproval',
			'event',
			'party',
			'sharedSpace'
		] as const)
			await this.core.db.deleteFrom(table).where('spaceUri', '=', space).execute();
		await this.listings.refresh(space);
	}

	/**
	 * Runs `task` in the space's lock with its people as the root's repo has them now, then brings the space's members
	 * and listing in line with what the task left. What the task writes through `live.root` is attributed to whoever
	 * its audit entry ({@link record}) names. The listing follows even when the change fails part way, after someone hid
	 * but before that was attributed, say, so it never goes on naming them.
	 */
	async change(space: string, task: (live: LiveSpace) => Promise<void>): Promise<void> {
		await this.locked(space, async () => {
			const live = await this.live(space);
			const changing: Changing = { live, before: new Map(live.people), written: [] };
			const { root } = live;
			live.root = noting(root, changing.written);

			try {
				try {
					await this.changing.run(changing, () => task(live));
				} finally {
					live.root = root;
				}

				if (changing.written.length)
					this.core.logger.warn('a shared space change wrote records no audit entry named anyone for', {
						space,
						records: changing.written.map((write) => write.record)
					});

				await this.syncPeople(live);
			} finally {
				await this.listings.refresh(space, changing.cause);
			}
		});
	}

	/** Runs `task` once the last task under `key` has settled. */
	async locked<T>(key: string, task: () => Promise<T>): Promise<T> {
		const previous = this.locks.get(key);

		const run = (async () => {
			await previous;

			return task();
		})();

		const settled = run.then(
			() => undefined,
			() => undefined
		);

		this.locks.set(key, settled);

		try {
			return await run;
		} finally {
			if (this.locks.get(key) === settled) this.locks.delete(key);
		}
	}

	/** The space's people as the root's own repo has them, since the index can be behind. */
	async live(space: string): Promise<LiveSpace> {
		const ref = parseSpaceUri(space);
		const kind = ref?.authority === this.core.rootDid ? sharedSpaceKind(ref.type) : null;

		if (!kind) throw new NotFoundError('That space does not exist');
		const root = await this.core.root();
		const people = new Map<string, PersonRecord>();
		let cursor: string | undefined;

		do {
			const page = await root.listSpaceRecords({ space, repo: root.did, collection: COLLECTION.person, cursor });

			for (const { rkey, value } of page.records) {
				const person = personRecord.safeParse(value);

				if (person.success && person.data.subject === rkey) people.set(rkey, person.data);
			}

			cursor = page.cursor;
		} while (cursor);

		return { space, kind, root, people };
	}

	/** The actor role to audit `viewer`'s change with, from the space's people as the root's repo has them now. */
	async assertCan(viewer: Viewer, space: string, capability: Capability): Promise<ActorRole> {
		return this.authorize(viewer, await this.live(space), capability);
	}

	/** The actor role to audit `actor`'s change with, when they hold `capability` in the space or are staff. */
	authorize(actor: Viewer, live: LiveSpace, capability: Capability): ActorRole {
		if (hasCapability(live.kind, live.people.get(actor.did), capability)) return 'member';

		if (actor.isStaff) return actorRole(actor);
		throw new ForbiddenError();
	}

	private personIn(live: LiveSpace, did: string): PersonRecord {
		const person = live.people.get(did);

		if (!person) throw new NotFoundError("They're not in it");

		return person;
	}

	private without(live: LiveSpace, did: string): Map<string, PersonRecord> {
		const people = new Map(live.people);
		people.delete(did);

		return people;
	}

	/**
	 * Refuses a change that would leave nobody able to manage the space's people, unless staff make it. Returns whether
	 * it does, so the audit entry notes it.
	 */
	private checkManagers(actor: Viewer, live: LiveSpace, after: Map<string, PersonRecord>): boolean {
		const manages = (people: Map<string, PersonRecord>) =>
			[...people.values()].some((person) => hasCapability(live.kind, person, 'people.manage'));

		if (manages(after) || !manages(live.people)) return false;

		if (!actor.isStaff) throw new UserError('Someone else has to be able to manage its people first');
		this.core.logger.warn('staff left a shared space nobody can manage', { space: live.space, actor: actor.did });

		return true;
	}

	/**
	 * Writes `person` for `by` (whoever made the change), then drops the invites and links they made if they can no
	 * longer add people.
	 */
	private async writePerson(live: LiveSpace, person: PersonRecord, by: string): Promise<void> {
		await this.assertMayHold(live.kind, person.subject, person.role, live.people.get(person.subject), by);

		const loses =
			hasCapability(live.kind, live.people.get(person.subject), 'people.manage') &&
			!hasCapability(live.kind, person, 'people.manage');

		await this.commit(live, person.subject, person, []);

		if (loses) await this.dropOffers(live, person.subject);
	}

	/**
	 * Adds `person` to the space for `by` (them, or whoever let them in) in one batch with `writes`, like deleting the
	 * invite they accepted, so either both happen or neither does.
	 */
	async admit(live: LiveSpace, person: PersonRecord, writes: RepoWrite[], by: string): Promise<void> {
		await this.assertMayHold(live.kind, person.subject, person.role, undefined, by);
		await this.commit(live, person.subject, person, writes);
	}

	/**
	 * Refuses making `did` a performer space's member unless their own profile has the performer sections on, since a
	 * member is a DJ who plays in the act (GLOSSARY.md). Someone who's a member already stays one, and every other role
	 * takes anyone. `by` picks whether the refusal speaks to them or to whoever was adding them.
	 */
	private async assertMayHold(
		kind: SpaceKind,
		did: string,
		role: string,
		before: PersonRecord | undefined,
		by: string
	): Promise<void> {
		const becomesMember = kind === 'performer' && role === 'member' && before?.role !== role;

		if (!becomesMember) return;
		await this.profiles.requireSection(did, 'performer', by === did ? MEMBER_REFUSAL.self : MEMBER_REFUSAL.other);
	}

	/** Takes `did` out, then the invites and links they made, which no longer stand. */
	private async deletePerson(live: LiveSpace, did: string): Promise<void> {
		await this.commit(live, did, null, []);
		await this.dropOffers(live, did);
	}

	/**
	 * Deletes the open invites and links `did` made, apart from ones they made as staff, in batches the PDS takes
	 * however many there are. Their person record changed first, so they can always be removed. One that's left
	 * behind, by a failure between batches, is refused at accept or join anyway, since its maker can't add people.
	 */
	private async dropOffers(live: LiveSpace, did: string): Promise<void> {
		const writes: RepoWrite[] = (await this.openOffersBy(live, did))
			.filter((offer) => !offer.staff)
			.map(({ collection, rkey }) => ({ action: 'delete', collection, rkey }));

		for (let start = 0; start < writes.length; start += OFFER_DELETE_BATCH) {
			const batch = writes.slice(start, start + OFFER_DELETE_BATCH);
			await live.root.applySpaceWrites(live.space, batch);

			for (const write of batch) await this.unindex({ space: live.space, ...write });
		}
	}

	/** The invites and links `did` made in the space that haven't run out, from the root's own repo. */
	async openOffersBy(live: LiveSpace, did: string): Promise<OpenOffer[]> {
		const offers: OpenOffer[] = [];

		for (const collection of [COLLECTION.invite, COLLECTION.inviteLink]) {
			let cursor: string | undefined;

			do {
				const page = await live.root.listSpaceRecords({ space: live.space, repo: live.root.did, collection, cursor });

				for (const { rkey, value } of page.records) {
					const offer = offerMaker.safeParse(value);

					if (
						offer.success &&
						(offer.data.invitedBy ?? offer.data.createdBy) === did &&
						!isExpired(offer.data.expiresAt)
					)
						offers.push({ collection, rkey, staff: offer.data.staff ?? false });
				}

				cursor = page.cursor;
			} while (cursor);
		}

		return offers;
	}

	/**
	 * Writes `did`'s person record, or deletes it when `person` is null, in one batch with `writes` (a few at most, so
	 * the batch stays small), then brings the index in line with all of them.
	 */
	private async commit(live: LiveSpace, did: string, person: PersonRecord | null, writes: RepoWrite[]): Promise<void> {
		const own: RepoWrite = person
			? {
					action: live.people.has(did) ? 'update' : 'create',
					collection: COLLECTION.person,
					rkey: did,
					record: validateRecord(COLLECTION.person, person)
				}
			: { action: 'delete', collection: COLLECTION.person, rkey: did };

		await live.root.applySpaceWrites(live.space, [own, ...writes]);

		if (person) {
			live.people.set(did, person);
			await this.savePerson(live.space, live.kind, person);
		} else live.people.delete(did);

		for (const write of [own, ...writes]) {
			if (write.action === 'delete') await this.unindex({ space: live.space, ...write });
			else if (write !== own)
				await this.index({ space: live.space, collection: write.collection, rkey: write.rkey, value: write.record });
		}
	}

	/** Everyone in the space reads it; those with a capability that writes also write. */
	private async syncPeople(live: LiveSpace): Promise<void> {
		const wanted = new Map(
			[...live.people.values()].map((person) => [
				person.subject,
				{ read: true, write: isWriter(capabilitiesIn(live.kind, person.capabilities)) }
			])
		);

		await reconcileMembers(this.core, { uri: live.space, wanted, others: [], joinable: true });

		try {
			await this.afterPeopleSync(live);
		} catch (error) {
			this.core.logger.warn("could not bring the spaces that follow a shared space's people in line", {
				err: error,
				space: live.space
			});
		}
	}

	private async savePerson(space: string, kind: SpaceKind, person: PersonRecord): Promise<void> {
		const row = {
			role: person.role,
			capabilities: JSON.stringify(capabilitiesIn(kind, person.capabilities)),
			hidden: person.hidden ? 1 : 0,
			via: person.via,
			addedBy: person.addedBy ?? null,
			source: person.source ?? null,
			createdAt: person.createdAt,
			updatedAt: person.updatedAt
		};

		await this.core.db
			.insertInto('spacePerson')
			.values({ spaceUri: space, did: person.subject, ...row })
			.onConflict((oc) => oc.columns(['spaceUri', 'did']).doUpdateSet(row))
			.execute();

		// Someone who never signed in here has no handle in the index yet. Looking them up learns it in the background, so
		// the space's pages name them by it soon, not by DID, and an identity that's slow to resolve holds up no write.
		await this.core.accounts.view(person.subject);
	}

	private async saveStatus(space: string, kind: SpaceKind, status: ListingStatusRecord): Promise<void> {
		const row = { kind, listed: status.listed ? 1 : 0, createdBy: status.createdBy, createdAt: status.createdAt };

		await this.core.db
			.insertInto('sharedSpace')
			.values({ spaceUri: space, ...row })
			.onConflict((oc) => oc.column('spaceUri').doUpdateSet(row))
			.execute();
	}

	/** How the audit log's summaries name someone. */
	async name(did: string): Promise<string> {
		const { handle } = await this.core.accounts.view(did);

		return handle ? `@${handle}` : did;
	}

	/**
	 * Records a change to the space in the audit log, and, inside {@link change}, attributes what it wrote there so far
	 * to `actor`, as staff unless `role` is member.
	 */
	async record(
		actor: Viewer,
		role: ActorRole,
		action: AuditAction,
		space: string,
		summary: string,
		details: Record<string, string | boolean | string[]>,
		changes?: AuditChange[]
	): Promise<void> {
		await this.core.audit.record({
			actor: actor.did,
			actorRole: role,
			action,
			subject: space,
			subjectKind: 'space',
			summary,
			changes,
			details
		});

		const changing = this.changing.getStore();

		if (changing?.live.space !== space) return;
		await this.attribute(changing, actor, role !== 'member');
	}

	/**
	 * Attributes each record `changing` wrote to `actor` in the party's or venue's space, hidden when they were hidden
	 * before or after it (hiding, leaving), and takes them off its list. A performer's space isn't an identity, so it
	 * gets none.
	 */
	private async attribute(changing: Changing, actor: Viewer, asStaff: boolean): Promise<void> {
		const { live, before } = changing;
		const hidden = !!(before.get(actor.did)?.hidden || live.people.get(actor.did)?.hidden);
		const cause = authorOf(actor, { hidden }, asStaff);
		// The listing the change rewrites after it is theirs too.
		changing.cause = cause;
		const written = changing.written.splice(0);

		if (!written.length || live.kind === 'performer') return;

		for (const write of written)
			await recordAttribution(this.core, live.space, live.space, {
				...write,
				via: 'root',
				...cause
			});
	}
}
