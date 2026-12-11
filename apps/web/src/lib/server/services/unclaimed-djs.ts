import { type Selectable, type SqlBool, sql } from 'kysely';
import type { localnetwork } from '#lib/lexicons/computer.ts';
import { COLLECTION } from '#lib/nsid.ts';
import { unclaimedDjPath } from '#lib/space-paths.ts';
import type { LexiconRead, PerformerRef, ProfileLink, Viewer } from '#lib/types.ts';
import { MAX_DJ_LINKS, type UnclaimedDjOption } from '#lib/unclaimed-djs.ts';
import { isValidRecord, validateRecord } from '../atproto/lexicons';
import { type RecordRef, type StoredRecord, xrpcErrorName } from '../atproto/repo-client';
import { rkeyOf } from '../atproto/spaces';
import { type Core, NotFoundError, UserError } from '../core';
import { nowIso } from '../db';
import type { UnclaimedDjTable } from '../db/schema';
import type { IndexedRepo } from '../happyview/indexed';
import { limit } from '../http';
import { parsePerformerUri, performerUri } from '../performer-uri';
import type { RateLimiter } from '../rate-limit';
import type { AccountService } from './accounts';
import { authorOf, recordAttribution } from './attributions';
import type { SharedSpaces } from './shared-spaces';
import { nameKey } from './venue-index';

/** The root's `computer.localnetwork.performer.unclaimed` record. */
export type UnclaimedDjRecord = LexiconRead<
	{
		name: string;
		links?: ProfileLink[];
		claimedBy?: string;
		claimedAt?: string;
		createdAt: string;
		updatedAt: string;
	},
	localnetwork.performer.unclaimed.Main
>;

export type UnclaimedDjView = {
	uri: string;
	rkey: string;
	cid: string;
	name: string;
	links: ProfileLink[];
	/** The DJ's account once they claimed it; every lineup naming it credits their profile from then on. */
	claimedBy: string | null;
	claimedAt: string | null;
	createdAt: string;
};

/** The links of `links` that `did` proved with Keytrace are theirs (provenLinks). */
export type ProvenLinks = (did: string, links: string[]) => Promise<string[]>;

/** How many DJs a search suggests. */
const SEARCH_LIMIT = 8;

/** Hosts a link's kind is read from, so a host pastes a link and never picks its type. */
const KIND_BY_HOST: [RegExp, string][] = [
	[/(^|\.)soundcloud\.com$/, 'soundcloud'],
	[/(^|\.)mixcloud\.com$/, 'mixcloud'],
	[/(^|\.)bandcamp\.com$/, 'bandcamp'],
	[/(^|\.)instagram\.com$/, 'instagram'],
	[/(^|\.)bsky\.app$/, 'bluesky'],
	[/(^|\.)(ra\.co|residentadvisor\.net)$/, 'residentAdvisor'],
	[/(^|\.)(youtube\.com|youtu\.be)$/, 'youtube'],
	[/(^|\.)spotify\.com$/, 'spotify'],
	[/(^|\.)twitch\.tv$/, 'twitch']
];

/** `text` as an http(s) URL, reading a bare `soundcloud.com/ada` as https, or null when it isn't one. */
function webUrl(text: string): URL | null {
	const trimmed = text.trim();

	try {
		const url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(trimmed) ? trimmed : `https://${trimmed}`);

		return url.protocol === 'https:' || url.protocol === 'http:' ? url : null;
	} catch {
		return null;
	}
}

/**
 * What makes two links the same page: the host without `www.`, `m.` or `open.`, and the path, in lower case and without
 * a trailing slash, leaving out the scheme, query and fragment. Profile addresses on the services DJs use ignore case.
 */
export function linkKey(url: URL): string {
	const host = url.hostname.toLowerCase().replace(/^(www|m|open)\./, '');

	return `${host}${url.pathname.toLowerCase().replace(/\/+$/, '')}`;
}

/** The links a host typed, as the record keeps them, each once, with its kind read from its host. */
export function parseLinks(texts: string[]): ProfileLink[] {
	const links = new Map<string, ProfileLink>();

	for (const text of texts) {
		if (!text.trim()) continue;
		const url = webUrl(text);

		if (!url) throw new UserError(`"${text.trim()}" isn't a web link`);
		const host = url.hostname.toLowerCase();
		const kind = KIND_BY_HOST.find(([pattern]) => pattern.test(host))?.[1] ?? 'website';

		links.set(linkKey(url), { kind, url: url.toString() });
	}

	if (links.size > MAX_DJ_LINKS) throw new UserError(`Add up to ${MAX_DJ_LINKS} links`);

	return [...links.values()];
}

/** `text` as a LIKE pattern that matches it literally, with `\` as the escape. */
const likeLiteral = (text: string) => text.replace(/[\\%_]/g, (char) => `\\${char}`);

/**
 * DJs a lineup names before they have a profile (performers decisions 8 to 10). Each is one public record in the
 * root's repo, so every lineup that names the same person points at one record and nobody types their links twice: the
 * lineup picker finds them by name or by any of their links, and adding someone whose link is already known gives back
 * the DJ that has it. Once the DJ proves who they are, by a Keytrace proof of one of the links or through a claim staff
 * approve, the record names their account and every lineup naming it credits their profile.
 *
 * The site keeps its own index of the records (`unclaimed_dj`) for the picker's searches, written with each write and
 * checked against the root's repo at startup and every hour; HappyView keeps the root's records for the directory.
 */
export class UnclaimedDjs {
	constructor(
		private readonly core: Core,
		private readonly sharedSpaces: Pick<SharedSpaces, 'live' | 'authorize' | 'record' | 'locked'>,
		private readonly indexedRepo: Pick<IndexedRepo, 'awaitWrite'>,
		private readonly keytrace: ProvenLinks,
		/** Per account, on top of the per-address limit every form post has. */
		private readonly limiter: RateLimiter
	) {}

	/**
	 * Unclaimed DJs for the lineup picker: those with any of `links`, then those whose name has `query` in it, shortest
	 * name first. A claimed one comes up only by a link, so the picker can offer their profile; by name a host finds
	 * them by their handle instead.
	 */
	async search(query: string, links: string[] = []): Promise<UnclaimedDjView[]> {
		const keys = links.flatMap((text) => {
			const url = webUrl(text);

			return url ? [linkKey(url)] : [];
		});

		const text = nameKey(query);
		const byLink = await this.withLinks(keys);

		const byName =
			text.length < 2
				? []
				: await this.core.db
						.selectFrom('unclaimedDj')
						.selectAll()
						.where('claimedBy', 'is', null)
						.where(sql<SqlBool>`name_key like ${`%${likeLiteral(text)}%`} escape '\\'`)
						.orderBy(sql`length(name)`)
						.orderBy('name')
						.limit(SEARCH_LIMIT)
						.execute();

		const found = new Map([...byLink, ...byName].map((row) => [row.uri, row]));

		return [...found.values()].slice(0, SEARCH_LIMIT).map(toView);
	}

	/**
	 * Adds a DJ to the party's lineups by name and links, for someone with events.manage in the party or staff. When one
	 * of the links is already a DJ's here, claimed or not, that DJ comes back (`reused`) and nothing is written, so a
	 * second host never makes a copy (a claimed one goes on the lineup as their profile). A new one gets an attribution
	 * in the party's space naming who added them.
	 */
	async add(
		actor: Viewer,
		party: string,
		input: { name: string; links: string[] }
	): Promise<{ dj: UnclaimedDjView; reused: boolean }> {
		const live = await this.sharedSpaces.live(party);

		if (live.kind !== 'party') throw new NotFoundError('That party does not exist');
		const role = this.sharedSpaces.authorize(actor, live, 'events.manage');

		if (!this.limiter.take(`unclaimed-djs:${actor.did}`))
			throw new UserError('Too many requests. Try again in a minute.', 429);
		const name = limit('The name', input.name.trim().replace(/\s+/g, ' '), 64);

		if (!name) throw new UserError("Enter the DJ's name");
		const links = parseLinks(input.links);

		// One add at a time, so two hosts adding the same link can't both find it free.
		return this.sharedSpaces.locked('unclaimed-djs', async () => {
			const [known] = await this.withLinks(links.map((link) => linkKey(new URL(link.url))));

			if (known) {
				this.core.logger.info('gave back the DJ a link already named', {
					uri: known.uri,
					party,
					claimed: !!known.claimedBy
				});

				return { dj: toView(known), reused: true };
			}

			const now = nowIso();

			const record = validateRecord(COLLECTION.performerUnclaimed, {
				name,
				...(links.length > 0 && { links }),
				createdAt: now,
				updatedAt: now
			});

			const root = await this.core.root();
			const ref = await root.createRecord({ collection: COLLECTION.performerUnclaimed, record });
			await this.save({ ...ref, value: record });

			await recordAttribution(this.core, party, party, {
				record: ref.uri,
				cid: ref.cid,
				action: 'create',
				via: 'root',
				...authorOf(actor, live.people.get(actor.did), role !== 'member')
			});

			await this.sharedSpaces.record(actor, role, 'performer.add', party, `Added ${name}, a DJ not on Local Network`, {
				performer: ref.uri
			});

			// SAFETY: save indexed the record it was given.
			return { dj: (await this.byUri(ref.uri))!, reused: false };
		});
	}

	async byRkey(rkey: string): Promise<UnclaimedDjView | null> {
		const row = await this.core.db.selectFrom('unclaimedDj').selectAll().where('rkey', '=', rkey).executeTakeFirst();

		return row ? toView(row) : null;
	}

	async byUri(uri: string): Promise<UnclaimedDjView | null> {
		const ref = parsePerformerUri(this.core.rootDid, uri);

		return ref?.kind === 'unclaimed' ? this.byRkey(ref.rkey) : null;
	}

	/**
	 * Whether `actor` can claim to be the DJ `uri` names (UnclaimedClaims): nobody has yet, and they have no claim on
	 * them open. Gives the DJ's name.
	 */
	async check(actor: Viewer, uri: string): Promise<{ name: string }> {
		const dj = await this.byUri(uri);

		if (!dj) throw new NotFoundError('That DJ does not exist');

		if (dj.claimedBy) throw new UserError('Someone already claimed this DJ');

		const open = await this.core.db
			.selectFrom('request')
			.select('uri')
			.where('requesterDid', '=', actor.did)
			.where('subjectUri', '=', dj.uri)
			.where('kind', '=', 'claim')
			.where('status', 'in', ['pending', 'changes_requested'])
			.executeTakeFirst();

		if (open) throw new UserError('You already have a claim waiting for review on this DJ');

		return { name: dj.name };
	}

	/** Gives the DJ `uri` names to `requester`, whose claim `request` staff (`actor`) approved (UnclaimedClaims). */
	async approve(actor: Viewer, uri: string, requester: string, request: string): Promise<{ name: string }> {
		const named = await this.byUri(uri);

		if (!named) throw new UserError('That DJ is gone');
		this.core.logger.info('staff approved a claim on an unclaimed DJ', { uri, request, by: actor.did });
		// Their profile takes over every lineup naming the DJ.
		const dj = await this.markClaimed(named.rkey, requester);

		return { name: dj.name };
	}

	/**
	 * Who a lineup credits for `ref`: once an unclaimed DJ is claimed, the profile of the account that claimed it, so its
	 * credits move to them without rewriting anyone's lineup. Any other performer is credited as it is.
	 */
	async credited(ref: PerformerRef): Promise<PerformerRef> {
		if (ref.kind !== 'unclaimed') return ref;
		const dj = await this.byRkey(ref.rkey);

		return dj?.claimedBy ? { kind: 'dj', did: dj.claimedBy } : ref;
	}

	/**
	 * Gives the DJ to `did`, whose profile takes over every lineup naming them. Callers check the proof: a staff-approved
	 * claim, or a Keytrace proof of one of the links. Has HappyView re-read the record so the directory credits them too.
	 */
	async markClaimed(rkey: string, did: string): Promise<UnclaimedDjView> {
		return this.sharedSpaces.locked('unclaimed-djs', async () => {
			const root = await this.core.root();
			const stored = await this.claimable(rkey);
			// SAFETY: save is the only writer of the table, and stores a record valid by the lexicon.
			const current = JSON.parse(stored.record) as UnclaimedDjRecord;
			const now = nowIso();

			const record = validateRecord(COLLECTION.performerUnclaimed, {
				...current,
				claimedBy: did,
				claimedAt: now,
				updatedAt: now
			});

			let ref: RecordRef;

			try {
				// Only over the version indexed, so of two claims at once the second is refused, whichever app made the first.
				ref = await root.putRecord({
					collection: COLLECTION.performerUnclaimed,
					rkey,
					record,
					swapRecord: stored.cid
				});
			} catch (cause) {
				if (xrpcErrorName(cause) !== 'InvalidSwap') throw cause;
				this.core.logger.info('an unclaimed DJ changed since it was indexed', { rkey, did });
				await this.reconcile();
				await this.claimable(rkey);
				throw new UserError('This DJ changed just now. Try again.', 409);
			}

			await this.save({ ...ref, value: record });
			this.core.logger.info('an unclaimed DJ was claimed', { uri: ref.uri, did });
			await this.indexedRepo.awaitWrite(root.did, COLLECTION.performerUnclaimed, rkey, ref.cid);

			// SAFETY: save indexed the record it was given.
			return (await this.byRkey(rkey))!;
		});
	}

	/** The DJ's row in the index, refused when it's gone or someone claimed it. */
	private async claimable(rkey: string): Promise<Selectable<UnclaimedDjTable>> {
		const row = await this.core.db.selectFrom('unclaimedDj').selectAll().where('rkey', '=', rkey).executeTakeFirst();

		if (!row) throw new NotFoundError('That DJ is gone');

		if (row.claimedBy) throw new UserError('Someone already claimed this DJ');

		return row;
	}

	/**
	 * Claims the DJ for the viewer when one of their verified Keytrace proofs is of one of the DJ's links: no staff
	 * review, since Keytrace checked they control it. Answers with the link it matched.
	 */
	async proveWithKeytrace(viewer: Viewer, rkey: string): Promise<{ dj: UnclaimedDjView; link: string }> {
		const dj = await this.byRkey(rkey);

		if (!dj) throw new NotFoundError('That DJ is gone');

		if (dj.claimedBy) throw new UserError('Someone already claimed this DJ');

		if (!this.limiter.take(`keytrace:${viewer.did}`))
			throw new UserError('Too many requests. Try again in a minute.', 429);

		const links = dj.links.map((link) => link.url);

		const [link] = await this.keytrace(viewer.did, links).catch((cause: unknown) => {
			this.core.logger.warn('could not read Keytrace proofs', { err: cause, did: viewer.did });
			throw new UserError("Couldn't check your Keytrace proofs. Try again in a minute.", 503);
		});

		if (!link) {
			this.core.logger.info('no Keytrace proof matched an unclaimed DJ', {
				rkey,
				did: viewer.did,
				links: links.length
			});
			throw new UserError("None of your Keytrace proofs are for this DJ's links");
		}

		const claimed = await this.markClaimed(rkey, viewer.did);

		await this.core.audit.record({
			actor: viewer.did,
			actorRole: 'member',
			action: 'performer.claim',
			subject: claimed.uri,
			subjectKind: 'profile',
			summary: `Claimed ${claimed.name} with a Keytrace proof of ${link}`,
			details: { link, via: 'keytrace' }
		});

		return { dj: claimed, link };
	}

	/**
	 * Brings the index in line with the root's records (at startup and every hour): indexes each valid one and drops
	 * the rows of records that are gone. Only the root's own repo counts.
	 */
	async reconcile(): Promise<void> {
		const root = await this.core.root();
		// The root's own repo: one the directory lacks would be dropped, then added twice. It could be the directory's once
		// a re-read that says it finished has read the account (LOC-1129).
		// ast-grep-ignore: no-direct-pds-read
		const records = await root.listRecords(COLLECTION.performerUnclaimed);
		const kept: string[] = [];

		for (const record of records) {
			if (!isValidRecord<UnclaimedDjRecord>(COLLECTION.performerUnclaimed, record.value)) {
				this.core.logger.warn('ignoring an invalid unclaimed DJ', { uri: record.uri });
				continue;
			}

			await this.save({ ...record, value: record.value });
			kept.push(record.uri);
		}

		const all = this.core.db.deleteFrom('unclaimedDj');
		const stale = await (kept.length ? all.where('uri', 'not in', kept) : all).executeTakeFirst();

		this.core.logger.info('reconciled unclaimed DJs', { kept: kept.length, dropped: Number(stale.numDeletedRows) });
	}

	/** Rows, claimed ones too, with any of `keys` among their links. */
	private async withLinks(keys: string[]): Promise<Selectable<UnclaimedDjTable>[]> {
		if (!keys.length) return [];

		return this.core.db
			.selectFrom('unclaimedDj')
			.selectAll()
			.where(sql<SqlBool>`exists (select 1 from json_each(unclaimed_dj.link_keys) where value in (${sql.join(keys)}))`)
			.orderBy('name')
			.limit(SEARCH_LIMIT)
			.execute();
	}

	private async save({ uri, cid, value }: StoredRecord & { value: UnclaimedDjRecord }): Promise<void> {
		const row = {
			rkey: rkeyOf(uri),
			name: value.name,
			nameKey: nameKey(value.name),
			linkKeys: JSON.stringify(
				(value.links ?? []).flatMap((link) => {
					const url = webUrl(link.url);

					return url ? [linkKey(url)] : [];
				})
			),
			claimedBy: value.claimedBy ?? null,
			record: JSON.stringify(value),
			cid,
			updatedAt: value.updatedAt
		};

		await this.core.db
			.insertInto('unclaimedDj')
			.values({ uri, ...row })
			.onConflict((oc) => oc.column('uri').doUpdateSet(row))
			.execute();
	}
}

/**
 * The DJ as the lineup picker offers them: their page, or once claimed, the profile a lineup names in its place (by
 * `handle`, or their DID while it isn't known).
 */
export function unclaimedDjOption(
	{ uri, rkey, name, links, claimedBy }: UnclaimedDjView,
	handle: string | null = null
): UnclaimedDjOption {
	const path = claimedBy ? `@${handle ?? claimedBy}` : unclaimedDjPath(rkey, name);

	return { uri, rkey, name, links, path };
}

/** Each DJ as the lineup picker offers them, with the handles of those who claimed theirs. */
export async function unclaimedDjOptions(
	accounts: Pick<AccountService, 'views'>,
	djs: UnclaimedDjView[]
): Promise<UnclaimedDjOption[]> {
	const handles = await accounts.views(djs.flatMap((dj) => (dj.claimedBy ? [dj.claimedBy] : [])));

	return djs.map((dj) => unclaimedDjOption(dj, dj.claimedBy ? handles.get(dj.claimedBy).handle : null));
}

/** The performer URI an unclaimed DJ's page path (`/dj/<key>/...`, or a whole link to it) names, or null for another. */
export function unclaimedDjUri(rootDid: string, input: string): string | null {
	const rkey = /(?:^|\/)dj\/([a-z2-7]{13})(?:[/?#]|$)/.exec(input.trim())?.[1];

	return rkey ? performerUri(rootDid, { kind: 'unclaimed', rkey }) : null;
}

function toView(row: Selectable<UnclaimedDjTable>): UnclaimedDjView {
	// SAFETY: save is the only writer of the table, and stores a record valid by the lexicon.
	const record = JSON.parse(row.record) as UnclaimedDjRecord;

	return {
		uri: row.uri,
		rkey: row.rkey,
		cid: row.cid,
		name: row.name,
		links: record.links ?? [],
		claimedBy: row.claimedBy,
		claimedAt: record.claimedAt ?? null,
		createdAt: record.createdAt
	};
}
