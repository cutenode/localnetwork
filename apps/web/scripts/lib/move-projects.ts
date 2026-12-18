// The one-off move of the root's last `computer.localnetwork.project` records onto performers (LOC-356). Projects are
// gone from the app, so this reads their records straight from the root's PDS, and the old record shapes live only
// here. See scripts/move-projects.ts for how it's run.
import { createHash } from 'node:crypto';
import { TID } from '@atproto/common-web';
import { enumBlobRefs } from '@atproto/lex-data';
import { type JsonObject, jsonToLex, type JsonValue } from '@atproto/lex-json';
import { z } from 'zod';
import { capabilitiesFor, isWriter } from '#lib/capabilities.ts';
import { epkDraftSchema } from '#lib/epk-schema.ts';
import type { EpkPhoto } from '#lib/epk.ts';
import { COLLECTION, SPACE_TYPE } from '#lib/nsid.ts';
import { validateRecord } from '#lib/server/atproto/lexicons.ts';
import {
	createSpaceIfMissing,
	isNotFound,
	listAllSpaceRecords,
	type ListedSpaceRecord,
	memberSpacePolicy,
	type RepoClient,
	type RootRepoClient
} from '#lib/server/atproto/repo-client.ts';
import {
	backstageSpace,
	currentSpaceUris,
	epkRequestSpace,
	parseSpaceRecordUri,
	plannerSpace,
	rkeyOf,
	sharedSpace,
	spaceRecordUri,
	spaceUri
} from '#lib/server/atproto/spaces.ts';
import { cityAddress } from '#lib/server/forms/sections.ts';
import { detailsText, sectionsText, withLangs } from '#lib/server/langs.ts';
import { performerUri } from '#lib/server/performer-uri.ts';
import { bookingDetailsSpace, DETAILS_KEY } from '#lib/server/services/booking-details.ts';
import { putDjListing } from '#lib/server/services/dj-listings.ts';
import { cidOf, photosOf } from '#lib/server/services/epk-fields.ts';
import { DJ_TYPE, PERFORMER_KEY } from '#lib/server/services/performer-index.ts';
import type { BookingDetails, Fee, FeeAmount } from '#lib/types.ts';

/** The collections projects lived in, which the app no longer names. */
export const PROJECT = 'computer.localnetwork.project';

export const PROJECT_DETAILS = 'computer.localnetwork.project.details';

/** The root space projects' private details lived in, which the app no longer makes. */
export const INDUSTRY_SPACE = 'computer.localnetwork.space.industry';

/** The one listing status record's key in each shared space. */
const LISTING_STATUS_KEY = 'self';

const fee = z.object({
	tier: z.string(),
	label: z.string().optional(),
	currency: z.string().optional(),
	minAmount: z.number().optional(),
	maxAmount: z.number().optional()
});

/** A project record as the root wrote them (`computer.localnetwork.project`, now deleted from the lexicons). */
const projectRecord = z.object({
	slug: z.string(),
	profile: z
		.object({
			name: z.string(),
			kind: z.string(),
			genres: z.array(z.string()),
			location: z.object({ city: z.string(), region: z.string().optional(), country: z.string() }).loose(),
			fees: z.array(fee).optional(),
			fee: fee.optional(),
			mixes: z.array(z.object({ title: z.string(), url: z.string() }).catchall(z.json())).optional()
		})
		.loose(),
	langs: z.array(z.string()).optional(),
	managers: z.array(z.string()),
	status: z.string(),
	createdBy: z.string(),
	createdAt: z.string(),
	updatedAt: z.string().optional()
});

type ProjectRecord = z.infer<typeof projectRecord>;

/** An old moderation request, as it named a project. */
const requestRecord = z
	.object({
		kind: z.string(),
		project: z.string().optional(),
		onBehalfOf: z.string().optional(),
		withdrawnAt: z.string().optional(),
		claim: z.object({ relationship: z.string() }).loose().optional()
	})
	.loose();

/** A project's private details, as the root kept them in the industry space. */
const detailsRecord = z.object({
	bookingEmail: z.string().optional(),
	bookingPhone: z.string().optional(),
	rateNotes: z.string().optional(),
	techRider: z.string().optional(),
	hospitality: z.string().optional()
});

const decisionRecord = z
	.object({ request: z.string(), outcome: z.string(), createdAt: z.string(), project: z.string().optional() })
	.loose();

/** A record someone wrote into a space, as the site last synced it. */
export type SpaceRecord = { repo: string; collection: string; rkey: string; cid: string; value: JsonObject };

/** A public record in someone's repo, as HappyView keeps it. */
export type PublicRecord = { did: string; collection: string; rkey: string; value: JsonObject };

/** What a move reads and writes through. */
export type MoveSources = {
	root: RootRepoClient;
	/** Other accounts this run holds a session for, whose own records it rewrites too. */
	sessions: Map<string, RepoClient>;
	/** Every account's records in `space`, as the site last synced them. */
	spaceRecords(space: string): Promise<SpaceRecord[]>;
	/** Every account's public records of `collection`, as HappyView keeps them. */
	publicRecords(collection: string): Promise<PublicRecord[]>;
	now: () => string;
	/** A fresh space key. */
	newKey: () => string;
	/** The bytes of a blob in the root's repo, like a project's avatar, to upload into a DJ's own. */
	rootBlob: (cid: string) => Promise<Uint8Array>;
	/** The bytes of a blob a record in `repo`'s repo in `space` names, like a draft's photo. Throws if it can't be read. */
	spaceBlob: (space: string, repo: string, cid: string) => Promise<Uint8Array>;
	/**
	 * Keeps the moved projects, with their mixes and blobs for LOC-755, before any project record goes. A save that throws
	 * stops the run there, so every project stays for the next run to read them from again.
	 */
	saveMixes: (mixes: MovedMixes) => Promise<void>;
};

/** One move's sources, with whose planners the run read. */
type PlannerSources = MoveSources & { planners: Set<string> };

/**
 * Each moved project by its URI: the performer it became, its whole record, its mixes, and the bytes (base64, by CID) of
 * every blob its record names, like a mix's tracklist. The root's PDS drops a blob once no record names it.
 */
export type MovedMixes = Record<
	string,
	{ performer: string; project: JsonObject; mixes: JsonValue[]; blobs: Record<string, string> }
>;

/** One project and what it becomes. */
export type ProjectMove = {
	uri: string;
	rkey: string;
	slug: string;
	name: string;
	/** The DJ whose own space the project becomes. */
	dj: string;
	/** The performer space's key: one it became already, or a fresh one. */
	skey: string;
	performer: string;
	/** What the run writes, or wrote, in words. */
	steps: string[];
	/** What it can't change, because someone else's repo holds it. */
	leftovers: string[];
	mixes: JsonValue[];
};

/** A DJ's profile that still shows what their fees cost, and what the run does about it. */
export type FeeMove = { did: string; steps: string[]; leftovers: string[] };

/** What a run looked through: a thing it names nowhere wasn't in there, which isn't the same as not being anywhere. */
export type Looked = {
	projects: number;
	/** The spaces of the site's copy it read, and how many records they hold between them. */
	spaces: Set<string>;
	spaceRecords: number;
	/** How many public records the directory gave it, by collection. */
	public: Record<string, number>;
	/** How many people's planners it read: only those it holds a session for. */
	planners: number;
};

export type MoveResult = { moves: ProjectMove[]; fees: FeeMove[]; written: number; looked: Looked };

/** The old project kinds of more than one DJ. Only a solo project becomes a DJ's own space, so the run leaves these. */
const GROUP_KINDS = new Set(['duo', 'group', 'collective', 'live']);

/** Any JSON object, as records and their fields hold them. */
export const jsonObject = z.record(z.string(), z.json());

/** A DJ's own performer space's subject. */
const djSubject = z.object({ $type: z.literal(DJ_TYPE), did: z.string() });

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

/**
 * The key of the root's copy of the record `rkey` in `repo`: the same each run, and another for each repo, since two
 * people's records can share a key (their drafts of one press kit always do). A hash, so nobody picks whose copy theirs
 * replaces, shaped as the TID these records' keys are.
 */
const heldKey = (repo: string, rkey: string) => {
	const hash = sha256(`${repo}/${rkey}`);

	// The high bit keeps it 13 characters long.
	return TID.fromTime(
		2 ** 52 + Number.parseInt(hash.slice(0, 13), 16),
		Number.parseInt(hash.slice(13, 15), 16)
	).toString();
};

/** `value` as plain JSON, its undefined fields left out. */
const json = (value: BookingDetails | Fee[] | FeeAmount[] | JsonObject[] | JsonObject): JsonValue =>
	z.json().parse(JSON.parse(JSON.stringify(value)));

/** `record` as the root would write it to `collection`, or null for one its PDS would refuse. */
function writable(collection: string, record: JsonObject) {
	try {
		return validateRecord(collection, record);
	} catch {
		return null;
	}
}

/** The blobs `record` names, wherever they sit: a PDS refuses a record naming one its writer doesn't hold. */
const blobsIn = (record: JsonObject) => [...enumBlobRefs(jsonToLex(record), { strict: false })];

/** A project's fee levels, reading a record from before `fees` as one level. */
const feeLevels = (profile: ProjectRecord['profile']) => profile.fees ?? (profile.fee ? [profile.fee] : []);

type FeeLevel = z.infer<typeof fee>;

/** The public part of each fee level: its tier and what it covers. */
const publicFees = (levels: FeeLevel[]): Fee[] => levels.map(({ tier, label }) => (label ? { tier, label } : { tier }));

/** What each fee level costs, for the private booking details. A level without a currency has no amount to keep. */
const feeAmounts = (levels: FeeLevel[]): FeeAmount[] =>
	levels.flatMap(({ tier, label, currency, minAmount, maxAmount }) =>
		currency && (minAmount !== undefined || maxAmount !== undefined)
			? [
					{
						tier,
						currency,
						...(label !== undefined && { label }),
						...(minAmount !== undefined && { minAmount }),
						...(maxAmount !== undefined && { maxAmount })
					}
				]
			: []
	);

/** A solo project's DJ: the manager who claimed it as themselves, else its creator when they manage it. */
const djOf = (project: ProjectRecord, relationships: Map<string, string>) =>
	project.managers.find((did) => relationships.get(did) === 'self') ??
	(project.managers.includes(project.createdBy) ? project.createdBy : null);

/** The space URI a moderation request is at, which the root's decision on it names. */
const requestUri = (moderation: string, { repo, rkey }: Pick<SpaceRecord, 'repo' | 'rkey'>) =>
	spaceRecordUri(moderation, repo, COLLECTION.request, rkey);

/** Who a request is by: whoever the root wrote it for, or whose repo it's in. */
const requesterOf = (root: string, repo: string, request: z.infer<typeof requestRecord>) =>
	(repo === root && request.onBehalfOf) || repo;

/** How people said they're connected to the project `uri`, from the requests the root approved, the latest one winning. */
function relationshipsTo(
	uri: string,
	root: string,
	moderation: string,
	records: SpaceRecord[],
	decisions: ListedSpaceRecord[]
) {
	const approved = decisions
		.flatMap(({ value }) => decisionRecord.safeParse(value).data ?? [])
		.filter(({ outcome, project }) => outcome === 'approved' && project === uri)
		.toSorted((a, b) => a.createdAt.localeCompare(b.createdAt));

	const requests = new Map(
		records.flatMap((record) =>
			record.collection === COLLECTION.request ? [[requestUri(moderation, record), record] as const] : []
		)
	);

	const found = new Map<string, string>();

	for (const decision of approved) {
		const record = requests.get(decision.request);
		const request = requestRecord.safeParse(record?.value).data;

		if (record && request?.claim && ['create', 'claim'].includes(request.kind))
			found.set(requesterOf(root, record.repo, request), request.claim.relationship);
	}

	return found;
}

/** The person record for `did` in a performer space, in `role`. */
const person = (did: string, role: 'member' | 'manager', now: string) =>
	validateRecord(COLLECTION.person, {
		subject: did,
		role,
		capabilities: capabilitiesFor('performer', role),
		hidden: false,
		via: 'moved',
		createdAt: now,
		updatedAt: now
	});

/**
 * Plans, and with `apply` makes, the move of every project in the root's repo: a solo project becomes its DJ's own
 * performer space (one they already have, or a new one under a fresh key, so the old press kit request space isn't
 * shared). A project it can't turn into a DJ is skipped and kept. Each run checks what's there first, so a second run
 * writes nothing. It throws before it writes anything while a project has fields its DJ's profile would still need,
 * since the project record goes.
 */
export async function moveProjects(given: MoveSources, options: { apply: boolean }): Promise<MoveResult> {
	const looked: Looked = { projects: 0, spaces: new Set(), spaceRecords: 0, public: {}, planners: 0 };
	const planners = new Set<string>();

	const sources: MoveSources = {
		...given,
		// Records from the spaces alpha hold its URIs for good, so they're read as URIs are written now, to compare and copy.
		spaceRecords: async (space) => {
			const records = await given.spaceRecords(space);

			if (!looked.spaces.has(space)) looked.spaceRecords += records.length;
			looked.spaces.add(space);

			return records.map((record) => ({ ...record, value: currentSpaceUris(record.value) }));
		},
		publicRecords: async (collection) => {
			const records = await given.publicRecords(collection);
			looked.public[collection] = records.length;

			return records;
		}
	};

	const { root } = sources;
	let written = 0;
	const moves: ProjectMove[] = [];
	const mixes: MovedMixes = {};
	/** The blobs each project names, read once every move is done. */
	const blobs: { uri: string; cids: string[] }[] = [];
	/** Each project's deletion, run once every move is done and the mixes are saved. */
	const deletions: (() => Promise<void>)[] = [];

	/** Runs `write` when applying, counting it, and says what it does either way. */
	const step: Step = async (move, what, write) => {
		move.steps.push(what);

		if (!options.apply) return;
		await write();
		written += 1;
	};

	const performers = await performerSpaces(root);
	const moderation = spaceUri(root.did, SPACE_TYPE.moderation, 'main');
	const requests = await sources.spaceRecords(moderation);

	// The alpha's hold its URIs too, like spaceRecords above.
	const decisions = (
		await listAllSpaceRecords(root, { space: moderation, repo: root.did, collection: COLLECTION.decision })
	).map((record) => ({ ...record, value: currentSpaceUris(record.value) }));

	const found = (await root.listRecords(PROJECT)).flatMap((stored) => {
		const parsed = projectRecord.safeParse(stored.value);

		if (!parsed.success) {
			console.warn(`skipping ${stored.uri}: not a project record this script reads`);

			return [];
		}

		const project = parsed.data;

		if (GROUP_KINDS.has(project.profile.kind)) {
			console.warn(`skipping ${stored.uri}: a ${project.profile.kind} project, which this run doesn't turn into a DJ`);

			return [];
		}

		const dj = djOf(project, relationshipsTo(stored.uri, root.did, moderation, requests, decisions));

		if (!dj) {
			console.warn(
				`skipping ${stored.uri}: none of its managers (${project.managers.join(', ') || 'none'}) claimed it as themselves or created it, so its DJ isn't known`
			);

			return [];
		}

		return [{ stored, project, dj }];
	});

	looked.projects = found.length;

	if (options.apply) {
		const fields = await Promise.all(found.map(({ dj, project }) => djFields(sources, dj, project)));
		const unset = fields.flatMap(({ blocking }) => blocking);

		if (unset.length) throw new Error(`Nothing was written: ${unset.join('\n')}`);
	}

	for (const { stored, project, dj } of found) {
		const rkey = rkeyOf(stored.uri);

		const existing =
			performers.find((space) => space.formerly.includes(stored.uri)) ?? performers.find((space) => space.dj === dj);

		const skey = existing?.skey ?? sources.newKey();
		const already = existing?.people ?? new Set<string>();

		const performer = performerUri(root.did, { kind: 'dj', did: dj });

		const move: ProjectMove = {
			uri: stored.uri,
			rkey,
			slug: project.slug,
			name: project.profile.name,
			dj,
			skey,
			performer,
			steps: [],
			leftovers: [],
			mixes: project.profile.mixes ?? []
		};

		moves.push(move);
		const now = sources.now();
		const space = sharedSpace(root.did, 'performer', skey);
		const via = { ...sources, planners };

		// 1. The performer space and its record, naming the project in `formerly`.
		if (!existing) {
			// No langs: a DJ's page is their profile.
			const record = validateRecord(COLLECTION.performer, {
				subject: { $type: DJ_TYPE, did: dj },
				formerly: [stored.uri],
				createdAt: project.createdAt,
				updatedAt: now
			});

			// Another solo project of the DJ's joins the space this run makes.
			performers.push({ skey, record, formerly: [stored.uri], dj, people: already });

			// A DJ is listed in Find DJs by their listing profile (below), not by their space.
			const status = validateRecord(COLLECTION.listingStatus, {
				listed: false,
				createdBy: root.did,
				createdAt: now
			});

			await step(move, `start the performer space ${space}`, async () => {
				await root.createSpace({ spaceType: SPACE_TYPE.performer, skey, policy: memberSpacePolicy() });
				await root.applySpaceWrites(space, [
					{ action: 'create', collection: COLLECTION.listingStatus, rkey: LISTING_STATUS_KEY, record: status },
					{ action: 'create', collection: COLLECTION.performer, rkey: PERFORMER_KEY, record }
				]);
			});
		} else if (!existing.formerly.includes(stored.uri)) {
			const record = validateRecord(COLLECTION.performer, {
				...existing.record,
				formerly: [...existing.formerly, stored.uri],
				updatedAt: now
			});

			Object.assign(existing, { record, formerly: [...existing.formerly, stored.uri] });

			await step(move, `name ${stored.uri} in ${space}'s formerly`, () =>
				root.putSpaceRecord({ space, collection: COLLECTION.performer, rkey: PERFORMER_KEY, record })
			);
		}

		// 2. Its people: the DJ in their own space, with the project's other managers as theirs.
		const people = new Map<string, 'member' | 'manager'>(project.managers.map((did) => [did, 'manager']));
		people.set(dj, 'member');

		for (const [did, role] of people) {
			if (already.has(did)) continue;
			already.add(did);
			const write = isWriter(capabilitiesFor('performer', role));

			await step(move, `add ${did} as ${role}`, async () => {
				await root.putSpaceRecord({
					space,
					collection: COLLECTION.person,
					rkey: did,
					record: person(did, role, now)
				});
				await root.putMember({ space, did, read: true, write });
			});
		}

		// 3. The private booking details, with what each fee level costs.
		await moveDetails(via, move, stored.uri, project, step);

		// 4. The public record old links redirect through.
		const formerly = await root.getRecord({ collection: COLLECTION.performerFormerly, rkey: project.slug });

		if (formerly?.value.performer !== performer || formerly?.value.project !== stored.uri)
			await step(move, `write the redirect record for /projects/${project.slug}`, () =>
				root.putRecord({
					collection: COLLECTION.performerFormerly,
					rkey: project.slug,
					record: validateRecord(COLLECTION.performerFormerly, {
						project: stored.uri,
						performer,
						createdAt: now
					}),
					swapRecord: formerly?.cid ?? null
				})
			);

		// 5. The project's fields on a DJ's own profile, when this run holds their session. Without it they're there already.
		await moveProfile(sources, move, dj, project, step);

		// An active project was in Find DJs, where a DJ is only once the root lists them, as staff approving them does.
		if (project.status === 'active' && !(await root.getRecord({ collection: COLLECTION.listingProfile, rkey: dj })))
			await step(move, `list ${dj} in Find DJs, as the project was`, () => putDjListing(root, dj));

		// 6. Everything that named the project now names the performer.
		await rewriteRecords(via, move, step);
		await movePressKitSpaces(via, move, step, now);
		await declineRequests(root, move, requests, decisions, step, now);

		mixes[stored.uri] = { performer, project: stored.value, mixes: move.mixes, blobs: {} };
		blobs.push({ uri: stored.uri, cids: blobsIn(stored.value).map(({ ref }) => ref.toString()) });

		deletions.push(() =>
			step(move, `delete ${stored.uri}`, async () => {
				await root.deleteRecord({ collection: PROJECT, rkey });
				await root
					.deleteSpaceRecord({ space: industrySpace(root.did), collection: PROJECT_DETAILS, rkey })
					.catch(() => undefined);
			})
		);
	}

	// 7. The projects go last, once they, their mixes and the blobs only they name are saved, so a run that stops part way,
	// or a blob that can't be read or a save that fails, leaves them for the next run to find again.
	if (options.apply && deletions.length) {
		for (const { uri, cids } of blobs)
			for (const cid of cids) mixes[uri].blobs[cid] = Buffer.from(await sources.rootBlob(cid)).toString('base64');

		await sources.saveMixes(mixes);
	}

	for (const remove of deletions) await remove();

	// 8. DJs' profiles that still show what their fees cost, under each DJ's own space, the ones this run made included.
	const djSpaces = new Map([...performers, ...moves].flatMap(({ dj, skey }) => (dj ? [[dj, skey] as const] : [])));
	const fees = await moveProfileFees(sources, djSpaces, step);
	looked.planners = planners.size;

	return { moves, fees, written, looked };
}

type Step = (move: Pick<ProjectMove, 'steps'>, what: string, write: () => Promise<object | void>) => Promise<void>;

const industrySpace = (rootDid: string) => spaceUri(rootDid, INDUSTRY_SPACE, 'main');

/** The root's performer spaces, with who each is for, what it was before, and who's in it. */
async function performerSpaces(root: RootRepoClient) {
	const found = [];

	for (const space of await root.listSpaces(SPACE_TYPE.performer)) {
		const stored = await root.getSpaceRecord({
			space,
			repo: root.did,
			collection: COLLECTION.performer,
			rkey: PERFORMER_KEY
		});

		if (!stored) continue;
		const { subject, formerly: was } = stored.value;
		const formerly = Array.isArray(was) ? was.map(String) : [];
		const records = await listAllSpaceRecords(root, { space, repo: root.did, collection: COLLECTION.person });

		found.push({
			skey: space.split('/').at(-1)!,
			record: stored.value,
			formerly,
			dj: djSubject.safeParse(subject).data?.did ?? null,
			people: new Set(records.map((record) => record.rkey))
		});
	}

	return found;
}

/**
 * The fee amounts `kept` booking details have, which of `amounts` they lack, and which they have another amount for at
 * the same tier and label.
 */
function mergedFees(kept: JsonObject, amounts: FeeAmount[]) {
	const fees = feeAmounts(z.array(fee).safeParse(kept.fees).data ?? []);
	const of = ({ tier, label }: FeeAmount) => fees.find((other) => other.tier === tier && other.label === label);
	const cost = ({ currency, minAmount, maxAmount }: FeeAmount) => JSON.stringify([currency, minAmount, maxAmount]);

	return {
		fees,
		added: amounts.filter((amount) => !of(amount)),
		others: amounts.filter((amount) => {
			const other = of(amount);

			return other && cost(other) !== cost(amount);
		})
	};
}

/**
 * The project's private details and fee amounts, into the performer's own booking details space, which only the root
 * is in (ADR 0011): the site shows them to whoever answers the performer's bookings. What's kept there already stays, and
 * a field or amount it holds differently is listed.
 */
async function moveDetails(sources: MoveSources, move: ProjectMove, uri: string, project: ProjectRecord, step: Step) {
	const { root } = sources;

	const stored = await root.getSpaceRecord({
		space: industrySpace(root.did),
		repo: root.did,
		collection: PROJECT_DETAILS,
		rkey: move.rkey
	});

	const old = stored?.value.project === uri ? detailsRecord.safeParse(stored.value.details).data : undefined;
	const langs = z.array(z.string()).safeParse(stored?.value.langs).data;
	const fees = feeAmounts(feeLevels(project.profile));

	if (!old && !fees.length) return;
	const space = spaceUri(root.did, SPACE_TYPE.bookingDetails, move.skey);

	const current = (await root.getSpace(space))
		? await root.getSpaceRecord({ space, repo: root.did, collection: COLLECTION.performerDetails, rkey: DETAILS_KEY })
		: null;

	const kept = jsonObject.safeParse(current?.value.details).data ?? {};
	const { fees: keptFees, added, others } = mergedFees(kept, fees);
	const offered = Object.entries(old ?? {});
	const missing = offered.filter(([name]) => !isSet(kept[name]));

	for (const [name, value] of offered)
		if (isSet(kept[name]) && kept[name] !== value)
			move.leftovers.push(`${space}'s ${name}: it has its own, not the project's ${JSON.stringify(value)}`);

	if (others.length)
		move.leftovers.push(`${space}'s fees: it has others for what the project's ${JSON.stringify(others)} cost`);

	if (!missing.length && !added.length) return;

	const details = {
		...kept,
		...Object.fromEntries(missing),
		...(added.length && { fees: json([...keptFees, ...added]) })
	};

	await step(move, `keep the booking details${fees.length ? ' and fee amounts' : ''} in ${space}`, async () => {
		await createSpaceIfMissing(root, bookingDetailsSpace(move.skey));
		await root.putSpaceRecord({
			space,
			collection: COLLECTION.performerDetails,
			rkey: DETAILS_KEY,
			record: validateRecord(COLLECTION.performerDetails, {
				details: json(details),
				...withLangs(detailsText(old), langs),
				updatedAt: sources.now()
			})
		});
	});
}

/**
 * The project's fields a DJ's profile holds, by section: the performer section's but its mixes (saved to a file
 * instead, decision 11), with the fee levels' public part, and the basics'. A project's name that isn't the profile's is
 * listed like any other field the profile holds differently, since the project record goes.
 */
const PROFILE_FIELDS = {
	performer: [
		'tagline',
		'genres',
		'travel',
		'formats',
		'setTypes',
		'setLength',
		'activeSince',
		'capacity',
		'highlights',
		'lookingFor',
		'fees'
	],
	basics: ['name', 'bio', 'pronouns', 'location', 'links', 'avatar']
} as const;

const SECTIONS = ['performer', 'basics'] as const;

/** Whether a field holds something: an empty list or text counts as none. */
const isSet = (value: JsonValue | undefined) =>
	value !== undefined && value !== '' && !(Array.isArray(value) && !value.length);

/** A project's fields that hold prose, which its `langs` names the languages of. */
const proseFields = z
	.object({ bio: z.string(), lookingFor: z.string(), travel: z.object({ notes: z.string().optional() }) })
	.partial();

const blobRef = z.object({ ref: z.object({ $link: z.string() }), mimeType: z.string() }).loose();

/**
 * The project's fields beside the DJ's own profile, read with their session, or else as the directory has it: the ones
 * the profile lacks, the ones it holds differently, and what stops the move, since the project record goes at the end.
 * Only their session can write their profile, so without it a field it lacks stops the move, and so does a copy older
 * than the project, which may lack what they've set since or hold what they've taken off.
 */
async function djFields(sources: MoveSources, dj: string, project: ProjectRecord) {
	const fees = publicFees(feeLevels(project.profile));
	// A profile names its place by an address (LOC-727), where a project kept a city.
	const { city, region, country } = project.profile.location;
	const location = cityAddress(city, region, country);

	const from = jsonObject.parse(
		JSON.parse(JSON.stringify({ ...project.profile, location, fees: fees.length ? fees : undefined }))
	);

	const offered = SECTIONS.flatMap((section) =>
		PROFILE_FIELDS[section].flatMap((name) => (isSet(from[name]) ? [{ section, name, value: from[name] }] : []))
	);

	const client = sources.sessions.get(dj);

	const stored = client
		? await client.getRecord({ collection: COLLECTION.profile, rkey: 'self' })
		: (await sources.publicRecords(COLLECTION.profile)).find(({ did, rkey }) => did === dj && rkey === 'self');

	const profile = stored?.value;

	const sections = {
		performer: jsonObject.safeParse(profile?.performer).data ?? {},
		basics: jsonObject.safeParse(profile?.basics).data ?? {}
	};

	const missing = offered.filter(({ section, name }) => !isSet(sections[section][name]));

	const differing = offered.flatMap(({ section, name, value }) => {
		const own = sections[section][name];

		return isSet(own) && JSON.stringify(own) !== JSON.stringify(value)
			? [`${dj}'s ${section}.${name}: their profile has its own, not the project's ${JSON.stringify(value)}`]
			: [];
	});

	const savedAt = Date.parse(z.string().catch('').parse(profile?.updatedAt));
	const isOlder = !client && !!profile && !!project.updatedAt && !(savedAt >= Date.parse(project.updatedAt));

	const unset =
		client && profile
			? []
			: missing.map(
					({ section, name, value }) =>
						`${dj}'s ${section}.${name}, theirs to set on their profile before the move: ${JSON.stringify(value)}`
				);

	const older = `${dj}'s profile: the directory's copy is older than the project, so save the profile once more before the move`;

	return { client, profile, sections, missing, differing, blocking: isOlder ? [...unset, older] : unset };
}

/**
 * The project's fields onto the DJ's own profile with their session: each one the profile lacks, its avatar uploaded into
 * their repo. Without it, or a profile, the fields still missing are listed with their values for them to set, and a
 * field their profile already holds differently is listed too.
 */
async function moveProfile(sources: MoveSources, move: ProjectMove, dj: string, project: ProjectRecord, step: Step) {
	const { client, profile, sections, missing, differing, blocking } = await djFields(sources, dj, project);
	move.leftovers.push(...blocking, ...differing);

	if (!client || !profile || !missing.length) return;
	const names = missing.map(({ section, name }) => `${section}.${name}`).join(', ');
	// The profile's languages gain the project's when any of its prose comes along, up to the three a profile names.
	const prose = proseFields.parse(Object.fromEntries(missing.map(({ name, value }) => [name, value])));
	const profileLangs = z.array(z.string()).safeParse(profile.langs).data ?? [];
	const langs = project.langs && [...new Set([...profileLangs, ...project.langs])].slice(0, 3);

	await step(move, `put ${names} on ${dj}'s profile`, async () => {
		for (const { section, name, value } of missing) {
			const avatar = name === 'avatar' ? blobRef.parse(value) : null;

			sections[section][name] = avatar
				? await client.uploadBlob(await sources.rootBlob(avatar.ref.$link), avatar.mimeType)
				: value;
		}

		return client.putRecord({
			collection: COLLECTION.profile,
			rkey: 'self',
			record: validateRecord(COLLECTION.profile, {
				...profile,
				...sections,
				...withLangs(sectionsText(prose, prose), langs),
				updatedAt: sources.now()
			})
		});
	});
}

/**
 * A profile's performer section and its fee levels, and whether any level still shows what it costs, as profiles from
 * before the amounts went private (decision 5) do.
 */
function profileFees(profile: JsonObject) {
	const section = jsonObject.safeParse(profile.performer).data ?? {};
	const levels = z.array(fee).safeParse(section.fees).data ?? [];

	const shows = levels.some(({ currency, minAmount, maxAmount }) =>
		[currency, minAmount, maxAmount].some((field) => field !== undefined)
	);

	return { section, levels, shows };
}

/**
 * DJs' profiles that still show what their fees cost. With the DJ's session, the amounts go into their booking details
 * beside any kept there already, and their profile keeps each level's tier and label. Without it, or before they have a
 * DJ page to keep the details under, the profile is listed.
 */
async function moveProfileFees(sources: MoveSources, djSpaces: Map<string, string>, step: Step): Promise<FeeMove[]> {
	const { root } = sources;
	const found: FeeMove[] = [];

	for (const { did, rkey, value } of await sources.publicRecords(COLLECTION.profile)) {
		if (rkey !== 'self' || !profileFees(value).shows) continue;
		const client = sources.sessions.get(did);
		const skey = djSpaces.get(did);
		// Read again from their repo, which the directory can be behind.
		const profile = client && (await client.getRecord({ collection: COLLECTION.profile, rkey: 'self' }));

		if (profile && !profileFees(profile.value).shows) continue;
		const move: FeeMove = { did, steps: [], leftovers: [] };
		found.push(move);

		if (!profile || !skey) {
			const until = skey ? '' : ' once they have a DJ page';
			const amounts = feeAmounts(profileFees(value).levels);
			move.leftovers.push(`${did}'s fees, theirs to save again${until}: ${JSON.stringify(amounts)}`);
			continue;
		}

		const { section, levels } = profileFees(profile.value);
		const space = spaceUri(root.did, SPACE_TYPE.bookingDetails, skey);

		const current = (await root.getSpace(space))
			? await root.getSpaceRecord({ space, repo: root.did, collection: COLLECTION.performerDetails, rkey: DETAILS_KEY })
			: null;

		const kept = jsonObject.safeParse(current?.value.details).data ?? {};
		const { fees: keptFees, added, others } = mergedFees(kept, feeAmounts(levels));

		if (others.length)
			move.leftovers.push(
				`${did}'s fees: their booking details have others for what their profile showed, ${JSON.stringify(others)}`
			);

		await step(move, `move what ${did}'s fees cost into ${space}`, async () => {
			if (added.length) {
				await createSpaceIfMissing(root, bookingDetailsSpace(skey));
				await root.putSpaceRecord({
					space,
					collection: COLLECTION.performerDetails,
					rkey: DETAILS_KEY,
					record: validateRecord(COLLECTION.performerDetails, {
						...current?.value,
						details: json({ ...kept, fees: json([...keptFees, ...added]) }),
						updatedAt: sources.now()
					})
				});
			}

			return client.putRecord({
				collection: COLLECTION.profile,
				rkey: 'self',
				record: validateRecord(COLLECTION.profile, {
					...profile.value,
					performer: json({ ...section, fees: json(publicFees(levels)) }),
					updatedAt: sources.now()
				})
			});
		});
	}

	return found;
}

/** Who can rewrite a public record of `did`'s: the root, or a session this run holds. */
const clientFor = (sources: MoveSources, did: string) =>
	did === sources.root.did ? sources.root : sources.sessions.get(did);

/**
 * Press kits, shows, follows, planner saves and slots, and booking threads that name the project, rewritten to name
 * the performer where this run can write them, and listed where it can't.
 */
async function rewriteRecords(sources: PlannerSources, move: ProjectMove, step: Step) {
	const { root } = sources;

	// The root's press kits.
	for (const kit of await root.listRecords(COLLECTION.epk)) {
		if (kit.value.project !== move.uri) continue;
		const { project: _project, ...rest } = kit.value;

		await step(move, `point the press kit ${kit.uri} at the performer`, () =>
			root.putRecord({
				collection: COLLECTION.epk,
				rkey: rkeyOf(kit.uri),
				record: validateRecord(COLLECTION.epk, { ...rest, performer: move.performer }),
				swapRecord: kit.cid
			})
		);
	}

	// Shows and follows, in whichever repo holds them.
	for (const [collection, field] of [
		[COLLECTION.show, 'project'],
		[COLLECTION.follow, 'subject']
	] as const)
		for (const record of await sources.publicRecords(collection)) {
			if (record.value[field] !== move.uri) continue;
			const client = clientFor(sources, record.did);
			const uri = `at://${record.did}/${collection}/${record.rkey}`;

			if (!client) {
				move.leftovers.push(`${uri}: ${record.did}'s to change`);
				continue;
			}

			// Read again from their repo, which the directory can be behind.
			const live = await client.getRecord({ collection, rkey: record.rkey });

			if (live?.value[field] !== move.uri) continue;
			const { project: _project, ...rest } = live.value;

			// A show keeps only what ties its calendar event to the performer: listings read the rest from the event.
			const value =
				collection === COLLECTION.show
					? { performer: move.performer, event: rest.event, createdAt: rest.createdAt }
					: { ...rest, subject: move.performer };

			await step(move, `point ${uri} at the performer`, () =>
				client.putRecord({
					collection,
					rkey: record.rkey,
					record: validateRecord(collection, value),
					swapRecord: live.cid
				})
			);
		}

	// Planner saves and slots, in each held session's own planner.
	for (const [did, client] of sources.sessions)
		if (await movePlanner(client, did, move, step)) sources.planners.add(did);

	// Booking threads: the root's opening record decides who a thread is with; the promoter's inquiry is theirs.
	for (const space of await root.listSpaces(SPACE_TYPE.booking))
		for (const record of await sources.spaceRecords(space)) {
			if (record.value.project !== move.uri) continue;
			const client = record.repo === root.did ? root : sources.sessions.get(record.repo);
			const where = `${space}/${record.repo}/${record.collection}/${record.rkey}`;

			if (!client) {
				move.leftovers.push(`${where}: ${record.repo}'s to change (the thread follows the root's opening record)`);
				continue;
			}

			// Read again from their repo: the site's copy may be from before an earlier run. The root's own has to answer.
			const live = await client
				.getSpaceRecord({ space, repo: client.did, collection: record.collection, rkey: record.rkey })
				.catch((cause: unknown) => {
					if (client === root) throw cause;
					move.leftovers.push(`${where}: ${unread(cause)}`);

					return null;
				});

			if (live?.value.project !== move.uri) continue;
			const { project: _project, ...rest } = live.value;

			await step(move, `point ${where} at the performer`, () =>
				client.putSpaceRecord({
					space,
					collection: record.collection,
					rkey: record.rkey,
					record: validateRecord(record.collection, { ...rest, performer: move.performer })
				})
			);
		}
}

/** Why a record of someone's who gave a session wasn't moved. An app password's session can't open spaces. */
const unread = (cause: unknown) => `couldn't be read with their session (${String(cause)})`;

/**
 * `did`'s planner save of the project, keyed by the performer instead, and its show slots naming the performer. Whether it
 * could be read.
 */
async function movePlanner(client: RepoClient, did: string, move: ProjectMove, step: Step): Promise<boolean> {
	const space = plannerSpace(did);

	const records = await listAllSpaceRecords(client, { space, repo: did }).catch((cause: unknown) => {
		// Someone who never opened their planner has none.
		if (isNotFound(cause)) return [];
		move.leftovers.push(`${did}'s planner: ${unread(cause)}`);

		return null;
	});

	if (!records) return false;

	for (const record of records) {
		if (record.collection === COLLECTION.plannerSave && record.value.project === move.uri) {
			const { project: _project, ...rest } = record.value;

			await step(move, `move ${did}'s planner save to the performer`, async () => {
				await client.putSpaceRecord({
					space,
					collection: COLLECTION.plannerSave,
					rkey: sha256(move.performer),
					record: validateRecord(COLLECTION.plannerSave, { ...rest, performer: move.performer })
				});
				await client.deleteSpaceRecord({ space, collection: COLLECTION.plannerSave, rkey: record.rkey });
			});
		}

		const lineup = z.array(jsonObject).safeParse(record.value.lineup).data ?? [];

		if (record.collection !== COLLECTION.plannerShow || !lineup.some((slot) => slot.project === move.uri)) continue;

		const moved = lineup.map(({ project, ...slot }) => ({
			...slot,
			performer: project === move.uri ? move.performer : (project ?? slot.performer)
		}));

		await step(move, `point ${did}'s planner show ${record.rkey} at the performer`, () =>
			client.putSpaceRecord({
				space,
				collection: COLLECTION.plannerShow,
				rkey: record.rkey,
				record: validateRecord(COLLECTION.plannerShow, { ...record.value, lineup: json(moved) })
			})
		);
	}

	return true;
}

/** The photos `record` names when it's a press kit draft. */
function draftPhotos(record: JsonObject): EpkPhoto[] {
	const draft = record.$type === COLLECTION.epkDraft ? epkDraftSchema.safeParse(record).data : undefined;

	return draft ? [...photosOf(draft.changes), ...photosOf(draft.previous ?? {})] : [];
}

/** A photo a draft names, with its bytes. */
type ReadPhoto = { photo: EpkPhoto; bytes: Uint8Array };

/** Each of `photos` with its bytes from `repo`'s repo in `space`, or null when one isn't there as it's named. */
async function readPhotos(sources: MoveSources, space: string, repo: string, photos: EpkPhoto[]) {
	const read: ReadPhoto[] = [];

	for (const photo of photos) {
		const bytes = await sources.spaceBlob(space, repo, cidOf(photo)).catch(() => null);

		if (bytes?.length !== photo.image.size) return null;
		read.push({ photo, bytes });
	}

	return read;
}

/** Uploads photos into the root's repo, or returns false when one's bytes aren't what the draft naming it says. */
async function holdPhotos(root: RootRepoClient, photos: ReadPhoto[]) {
	for (const { photo, bytes } of photos) {
		const held = await root.uploadBlob(bytes, photo.image.mimeType);

		if (held.ref.$link !== cidOf(photo) || held.mimeType !== photo.image.mimeType) return false;
	}

	return true;
}

/**
 * The press kit requests and grants, and the backstage drafts, from the spaces keyed by the project into the ones
 * keyed by the performer, with the same members. The root copies what others wrote on their behalf, as it does for an
 * account whose PDS can't write to spaces, with the photos a draft names; the old spaces stay, unread. Of what others
 * wrote, only requests and drafts are copied: grants and the answers to requests count only from the root, and a copy
 * would be the root's. A record the root's PDS would refuse is listed, and so is a draft whose photos can't be copied.
 */
async function movePressKitSpaces(sources: MoveSources, move: ProjectMove, step: Step, now: string) {
	const { root } = sources;

	// Anyone can ask to see a press kit, as the app makes request spaces; only its people write in a backstage.
	for (const [spaceOf, type, written, publicWrite] of [
		[epkRequestSpace, SPACE_TYPE.epkRequests, COLLECTION.epkRequest, true],
		[backstageSpace, SPACE_TYPE.backstage, COLLECTION.epkDraft, false]
	] as const) {
		const from = spaceOf(root.did, move.rkey);
		const to = spaceOf(root.did, move.skey);

		if (from === to || !(await root.getSpace(from))) continue;

		const records = (await sources.spaceRecords(from)).filter(
			(record) => record.repo === root.did || record.collection === written
		);

		const copyKey = (repo: string, rkey: string) => (repo === root.did ? rkey : heldKey(repo, rkey));
		// What the root holds there now, by `collection/rkey`: the site's copy may be from before an earlier run.
		const held = new Set<string>();

		if (await root.getSpace(to))
			for (const collection of new Set(records.map((record) => record.collection)))
				for (const { rkey } of await listAllSpaceRecords(root, { space: to, repo: root.did, collection }))
					held.add(`${collection}/${rkey}`);

		const missing: {
			uri: string;
			repo: string;
			collection: string;
			key: string;
			record: JsonObject;
			photos: ReadPhoto[];
		}[] = [];

		for (const { repo, collection, rkey, value } of records) {
			const isRoots = repo === root.did;
			const key = copyKey(repo, rkey);

			if (held.has(`${collection}/${key}`)) continue;

			const uri = spaceRecordUri(from, repo, collection, rkey);
			const asked = parseSpaceRecordUri(z.string().catch('').parse(value.request));

			// A grant or answer names its request, which is the root's copy now. Only the root's own record may name someone
			// in onBehalfOf: anyone else's names its writer, whatever it says.
			const copy = writable(
				collection,
				isRoots
					? {
							...value,
							...(asked && {
								request: spaceRecordUri(to, root.did, asked.collection, copyKey(asked.author, asked.rkey))
							})
						}
					: { ...value, onBehalfOf: repo, updatedAt: value.updatedAt ?? now }
			);

			// The root holds what its own records name already. Of what others' name, only a draft's photos are copied.
			const photos = copy && !isRoots ? draftPhotos(copy) : [];

			if (!copy || (!isRoots && blobsIn(copy).length !== photos.length)) {
				move.leftovers.push(`${uri}: ${repo}'s to write again, since the root can't write it as it is`);
				continue;
			}

			const read = await readPhotos(sources, from, repo, photos);

			if (read) missing.push({ uri, repo, collection, key, record: copy, photos: read });
			else move.leftovers.push(`${uri}: ${repo}'s draft to save again, since its photos can't be copied`);
		}

		if (!missing.length) continue;
		const members = await root.listMembers(from);

		await step(move, `copy ${missing.length} records from ${from} to ${to}`, async () => {
			await createSpaceIfMissing(root, {
				spaceType: type,
				skey: move.skey,
				policy: memberSpacePolicy({ publicWrite })
			});

			for (const member of members) await root.putMember({ space: to, ...member });

			for (const { uri, repo, collection, key, record, photos } of missing) {
				if (await holdPhotos(root, photos)) await root.putSpaceRecord({ space: to, collection, rkey: key, record });
				else move.leftovers.push(`${uri}: ${repo}'s draft to save again, since its photos can't be copied`);
			}
		});
	}
}

/**
 * Open requests to create, claim or change projects, which nothing can approve now: each gets a decision turning it
 * down, with a note saying where the project went. `decisions` are the root's own, as only those decide anything.
 */
async function declineRequests(
	root: RootRepoClient,
	move: ProjectMove,
	records: SpaceRecord[],
	decisions: ListedSpaceRecord[],
	step: Step,
	now: string
) {
	const moderation = spaceUri(root.did, SPACE_TYPE.moderation, 'main');
	// The latest decision on each request: one sent back for changes is still open.
	const decided = new Map<string, { outcome: string; createdAt: string }>();

	for (const { value } of decisions) {
		const decision = decisionRecord.safeParse(value).data;
		const previous = decision && decided.get(decision.request);

		if (decision && (!previous || previous.createdAt < decision.createdAt)) decided.set(decision.request, decision);
	}

	const note = `This is now ${move.name}'s profile.`;

	for (const record of records) {
		const request = record.collection === COLLECTION.request ? requestRecord.safeParse(record.value).data : null;

		if (!request || request.project !== move.uri || request.withdrawnAt) continue;
		const uri = requestUri(moderation, record);
		const outcome = decided.get(uri)?.outcome;

		if (outcome && outcome !== 'changesRequested') continue;

		await step(move, `decline the open ${request.kind} request ${uri}`, () =>
			root.createSpaceRecord({
				space: moderation,
				collection: COLLECTION.decision,
				record: validateRecord(COLLECTION.decision, {
					request: uri,
					requestCid: record.cid,
					requester: requesterOf(root.did, record.repo, request),
					outcome: 'rejected',
					reason: note,
					langs: ['en'],
					decidedBy: root.did,
					createdAt: now
				})
			})
		);
	}
}

/** What a run did or would do, in lines for the terminal. */
export function report(result: MoveResult, apply: boolean): string[] {
	const lines = result.moves.flatMap((move) => [
		`${move.uri} (${move.slug}) -> ${move.dj}'s own space, ${move.performer}`,
		...(move.steps.length ? move.steps.map((line) => `  ${apply ? 'did' : 'would'}: ${line}`) : ['  nothing to do']),
		...move.leftovers.map((line) => `  left as is: ${line}`)
	]);

	const fees = result.fees.flatMap((move) => [
		`${move.did}'s profile shows what their fees cost`,
		...move.steps.map((line) => `  ${apply ? 'did' : 'would'}: ${line}`),
		...move.leftovers.map((line) => `  left as is: ${line}`)
	]);

	const { projects, spaces, spaceRecords, public: directory, planners } = result.looked;
	const given = Object.entries(directory).map(([collection, records]) => `${records} ${collection}`);

	return [
		...lines,
		...fees,
		`Looked through ${projects} projects, ${spaceRecords} records in ${spaces.size} spaces of the site's copy, and from the directory, of the accounts that signed in: ${given.join(', ') || 'nothing'}.`,
		`Read the planners of ${planners} accounts. Nobody else's can be read, so a save or lineup slot there that names a project isn't listed.`,
		apply ? `${result.written} writes.` : `Dry run: nothing written. Run again with --apply to write.`
	];
}
