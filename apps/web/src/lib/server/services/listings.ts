import { createHash } from 'node:crypto';
import { isObject } from '@atproto/lex-data';
import type { JsonObject, JsonValue } from '@atproto/lex-json';
import { isListedRole, SPACE_KINDS, type SpaceKind } from '#lib/capabilities.ts';
import { COLLECTION } from '#lib/nsid.ts';
import { validateRecord } from '../atproto/lexicons';
import { type RecordRef, type StoredRecord, xrpcErrorName } from '../atproto/repo-client';
import { parseSpaceUri, publicRecordUri, rkeyOf, sharedSpace } from '../atproto/spaces';
import { canonicalJson } from '../audit/chain';
import type { Core } from '../core';
import { nowIso } from '../db';
import type { IndexedRepo } from '../happyview/indexed';
import { type AttributionWrite, recordAttribution } from './attributions';
import type { FlagService } from './flags';

/**
 * What a listing shows of its space beyond its people, from the kind's {@link ListingSource}, with the languages its
 * fields' text is in, as the space's record names them.
 */
export type ListingFields = { name: string; fields?: JsonObject; langs?: string[] };

/** Reads what a kind's public page shows, or null when there's nothing to list yet. */
export type ListingSource = { publicFields(space: string): Promise<ListingFields | null> };

/** The listing's kind for each kind of space: a listed performer is an act, since a DJ under their own name has a profile. */
const LISTING_KIND = { performer: 'act', party: 'party', venue: 'venue' } as const satisfies Record<SpaceKind, string>;

/** At most this many people go in a listing, as its lexicon allows. */
const MAX_PEOPLE = 50;

const digestKey = (space: string) => `listing_digest:${space}`;

/**
 * Who a listing write is attributed to: whoever's change to the space caused it, or the root when nobody's did (the
 * hourly reconcile, a synced record).
 */
export type ListingCause = Pick<AttributionWrite, 'author' | 'staff' | 'hidden'>;

const digestOf = (record: JsonObject) => createHash('sha256').update(canonicalJson(record)).digest('base64url');

/** How deep a listing's fields are taken apart to leave something out: its sections, and the fields of each. */
const SECTION_LEVELS = 2;

/**
 * `value` without what `names` finds someone hidden in, or undefined when it's gone whole. Lists lose the entries that
 * name them and objects the fields, down to `levels` of them: below that it goes whole, so a section's location never
 * loses just a part it needs.
 */
function without(value: JsonValue, names: (value: JsonValue) => boolean, levels: number): JsonValue | undefined {
	if (!names(value)) return value;

	if (Array.isArray(value)) return value.filter((entry) => !names(entry));

	if (!isObject(value) || levels === 0) return undefined;

	return Object.fromEntries(
		Object.entries(value).map(([key, field]) => [key, field === undefined ? field : without(field, names, levels - 1)])
	);
}

/** A published listing's digest, leaving out what changes on every write. */
const publishedDigest = ({ value }: StoredRecord) => {
	const { $type: _type, updatedAt: _updatedAt, ...record } = value;

	return digestOf(record);
};

/**
 * Writes each listed act's, party's or venue's public listing to the root's repo, from its space, so HappyView can
 * index what spaces keep from it. A listing holds only what the public page shows, the people in a listed role who
 * haven't hidden, and a performer's managers who haven't; it never holds capabilities, how anyone came in, invites or
 * requests. What its public sections say of someone hidden (a link to their account, say) is left out too, and a
 * listing that would still name them is deleted. It's rewritten only when it would change, and deleted when the space
 * isn't listed or its kind has nothing to list. A listing points at a public page, so none is written until the
 * `spacePages` flag is on for signed-out visitors, and turning it off takes them down. A refresh waits for HappyView to
 * serve what it wrote, so the next page and search show it.
 */
export class ListingWriter {
	/** The latest refresh of each space, and one that hasn't started yet, which later calls share. */
	private readonly runs = new Map<string, Promise<void>>();
	private readonly waiting = new Map<string, Promise<void>>();
	/** Who caused the waiting run of each space, for its attribution. */
	private readonly causes = new Map<string, ListingCause>();

	constructor(
		private readonly core: Core,
		private readonly flags: Pick<FlagService, 'evaluate'>,
		private readonly sources: Partial<Record<SpaceKind, ListingSource>>,
		private readonly repos: Pick<IndexedRepo, 'awaitWrite'>
	) {}

	/**
	 * Brings the space's listing in line with the space, attributing a write or delete to `cause` (the root without
	 * one). Calls while one runs share the next run, so a burst of synced records writes once, attributed to the person
	 * among them if any, then waits for HappyView to serve the write. A failure is logged; the hourly reconcile tries
	 * again.
	 */
	refresh(space: string, cause?: ListingCause): Promise<void> {
		if (cause) this.causes.set(space, cause);
		const waiting = this.waiting.get(space);

		if (waiting) return waiting;
		const before = this.runs.get(space);

		const run = (async () => {
			await before;
			this.waiting.delete(space);
			const by = this.causes.get(space);
			this.causes.delete(space);

			try {
				const written = await this.update(space, undefined, by);

				if (written !== undefined)
					await this.repos.awaitWrite(this.core.rootDid, COLLECTION.listing, rkeyOf(space), written);
			} catch (error) {
				this.core.logger.warn("could not update a space's listing", { err: error, space });
			}
		})();

		this.waiting.set(space, run);
		this.runs.set(space, run);
		void run.finally(() => {
			if (this.runs.get(space) === run) this.runs.delete(space);
		});

		return run;
	}

	/**
	 * Checks every listing against the root's repo (run at startup and every hour): rewrites the ones that differ,
	 * deletes the ones whose space isn't listed, and deletes listings whose space is gone.
	 */
	async reconcile(): Promise<void> {
		const root = await this.core.root();
		// The root's own repo: each listing is checked against what the root wrote, which a directory that's behind can't say.
		// ast-grep-ignore: no-direct-pds-read
		const records = await root.listRecords(COLLECTION.listing);
		const published = new Map(records.map((record) => [rkeyOf(record.uri), record]));
		const spaces = await this.core.db.selectFrom('sharedSpace').select('spaceUri').execute();

		for (const { spaceUri } of spaces) {
			// Every sharedSpace row's URI parses: saveStatus only runs for a space index() or live() parsed.
			const skey = parseSpaceUri(spaceUri)!.skey;

			try {
				await this.update(spaceUri, published.get(skey) ?? null);
			} catch (error) {
				this.core.logger.warn("could not check a space's listing", { err: error, space: spaceUri });
			}

			published.delete(skey);
		}

		// Listings of spaces the index doesn't know: kept while the space is there, since the index may be catching up.
		for (const rkey of published.keys()) {
			const exists = await Promise.all(SPACE_KINDS.map((kind) => root.getSpace(sharedSpace(root.did, kind, rkey))));

			if (exists.some(Boolean)) continue;
			await root.deleteRecord({ collection: COLLECTION.listing, rkey });
			this.core.logger.info('deleted the listing of a space that is gone', { rkey });
		}
	}

	/**
	 * Writes or deletes the space's listing, attributed to `cause`. `published` is the listing as the root's repo has
	 * it, when known. Returns the CID it wrote, null when it deleted the listing, or undefined when it changed nothing.
	 */
	private async update(
		space: string,
		published?: StoredRecord | null,
		cause?: ListingCause
	): Promise<string | null | undefined> {
		const { db } = this.core;
		const rkey = parseSpaceUri(space)?.skey;

		if (!rkey) return undefined;

		const status = await db
			.selectFrom('sharedSpace')
			.select(['kind', 'listed'])
			.where('spaceUri', '=', space)
			.executeTakeFirst();

		const source = status && this.sources[status.kind];
		// As a signed-out visitor sees it, since a listing sends them to the page: only once it's on for them.
		const { spacePages } = await this.flags.evaluate(null);
		const fields = status?.listed === 1 && source && spacePages ? await source.publicFields(space) : null;
		const stored = await db.selectFrom('kv').select('value').where('key', '=', digestKey(space)).executeTakeFirst();
		const record = status && fields && (await this.build(space, status.kind, fields));
		const root = await this.core.root();

		const current = () => (published === undefined ? this.published(rkey) : published);

		if (!status || !record) {
			// Nothing was written since the last check, so there's nothing to delete.
			if (published === undefined && !stored) return undefined;

			const had = !!(await current());

			if (had) {
				await root.deleteRecord({ collection: COLLECTION.listing, rkey });
				this.core.logger.info('deleted a listing', { space });
			}

			await db.deleteFrom('kv').where('key', '=', digestKey(space)).execute();

			// A space the index forgot is gone, so there's no log left to record the delete in.
			if (had && status)
				await this.attribute(space, status.kind, cause, {
					record: publicRecordUri(root.did, COLLECTION.listing, rkey),
					action: 'delete'
				});

			return had ? null : undefined;
		}

		const digest = digestOf(record);

		if (published === undefined && stored?.value === digest) return undefined;
		const before = await current();

		const ref = !before || publishedDigest(before) !== digest ? await this.write(space, rkey, record, before) : null;

		await db
			.insertInto('kv')
			.values({ key: digestKey(space), value: digest })
			.onConflict((oc) => oc.column('key').doUpdateSet({ value: digest }))
			.execute();

		if (!ref) return undefined;
		await this.attribute(space, status.kind, cause, {
			record: ref.uri,
			cid: ref.cid,
			action: before ? 'update' : 'create'
		});

		return ref.cid;
	}

	/** Records a party's or venue's listing write in its log (Q1a), named by its space. A performer's has no log. */
	private async attribute(
		space: string,
		kind: SpaceKind,
		cause: ListingCause | undefined,
		write: Pick<AttributionWrite, 'record' | 'cid' | 'action'>
	): Promise<void> {
		if (kind === 'performer') return;

		await recordAttribution(this.core, space, space, {
			...write,
			via: 'root',
			...(cause ?? { author: this.core.rootDid })
		});
	}

	/** The listing, without what its fields say of anyone hidden in it, or null when it'd still name them. */
	private async build(space: string, kind: SpaceKind, fields: ListingFields): Promise<JsonObject | null> {
		const rows = await this.core.db
			.selectFrom('spacePerson')
			.select(['did', 'role', 'hidden'])
			.where('spaceUri', '=', space)
			// Oldest first; by DID among people added together, so the same people always read the same.
			.orderBy('createdAt')
			.orderBy('did')
			.execute();

		const shown = rows.filter((row) => row.hidden === 0);

		const people = shown
			.filter((row) => isListedRole(kind, row.role))
			.slice(0, MAX_PEOPLE)
			.map(({ did, role }) => ({ did, role }));

		// A performer's managers, who work for it without the credit, so the directory can tell who to ask.
		const managers = shown
			.flatMap((row) => (kind === 'performer' && row.role === 'manager' ? [row.did] : []))
			.slice(0, MAX_PEOPLE);

		// Round-tripped, so a field left undefined is gone before the digest and the safety check read it.
		const record: JsonObject = JSON.parse(
			JSON.stringify({ kind: LISTING_KIND[kind], ...fields, people, ...(managers.length > 0 && { managers }) })
		);

		const hidden = rows.flatMap((row) => (row.hidden === 1 ? [row.did] : []));

		const names = (value: JsonValue) => {
			const json = JSON.stringify(value);

			return hidden.some((did) => json.includes(did));
		};

		if (!names(record)) return record;

		const unnamed: JsonObject = JSON.parse(
			JSON.stringify({ ...record, fields: without(record.fields ?? {}, names, SECTION_LEVELS) })
		);

		if (names(unnamed)) {
			this.core.logger.error("taking down a listing that can't be written without naming someone hidden", { space });

			return null;
		}

		return unnamed;
	}

	/** The listing as the root's own repo has it now, which is what each write swaps out. */
	private async published(rkey: string): Promise<StoredRecord | null> {
		const root = await this.core.root();

		// The root's own repo, since a write has to swap the record that's there now.
		// ast-grep-ignore: no-direct-pds-read
		return root.getRecord({ collection: COLLECTION.listing, rkey });
	}

	/** Writes over exactly the listing that was read, reading it again once if it changed in between. */
	private async write(
		space: string,
		rkey: string,
		record: JsonObject,
		before: StoredRecord | null
	): Promise<RecordRef> {
		const root = await this.core.root();
		const value = validateRecord(COLLECTION.listing, { ...record, updatedAt: nowIso() });

		const put = (swap: StoredRecord | null) =>
			root.putRecord({ collection: COLLECTION.listing, rkey, record: value, swapRecord: swap?.cid ?? null });

		let ref: RecordRef;

		try {
			ref = await put(before);
		} catch (error) {
			if (xrpcErrorName(error) !== 'InvalidSwap') throw error;
			ref = await put(await this.published(rkey));
		}

		this.core.logger.info('wrote a listing', { space });

		return ref;
	}
}
