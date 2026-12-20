import { XRPCError } from '@atproto/api';
import { TID } from '@atproto/common-web';
import { isValidRecordKey } from '@atproto/syntax';
import {
	type BlobJson,
	type JsonRecord,
	type MemberSpacePolicy,
	type RecordRef,
	recordCid,
	type RepoWrite,
	type RootRepoClient,
	type StoredRecord
} from '../atproto/repo-client';
import { currentSpaceUris, parseSpaceUri, rkeyOf, spaceUri } from '../atproto/spaces';
import type { RecordEvent } from './happyview';

/** The most writes a PDS takes in one applyWrites, to a repo or a space (MAX_WRITES in @atproto/pds). */
const MAX_WRITES = 200;

const assertBatchSize = (writes: RepoWrite[]) => {
	if (writes.length > MAX_WRITES) throw new XRPCError(400, 'InvalidRequest', `Too many writes. Max: ${MAX_WRITES}`);
};

/** A record as a RepoClient reads it. */
const asRead = (record: StoredRecord | undefined): StoredRecord | null =>
	record ? { ...record, value: currentSpaceUris(record.value) } : null;

/**
 * An in-memory stand-in for a network of PDSes, shared by every fake client
 * so tests can observe what each account wrote where.
 */
export class FakeNetwork {
	/** key: `${space}|${repo}|${collection}|${rkey}` */
	readonly spaceRecords = new Map<string, StoredRecord>();
	/** key: `${repo}|${collection}|${rkey}` */
	readonly records = new Map<string, StoredRecord>();
	readonly spaces = new Map<
		string,
		{ uri: string; policy: MemberSpacePolicy; members: Map<string, { read: boolean; write: boolean }> }
	>();
	/** Each blob, by CID, with the type its uploader gave, which a PDS serves it as. */
	readonly blobs = new Map<string, { bytes: Uint8Array; mimeType: string }>();
	/** Which repos hold each blob, by CID: a PDS refuses a record whose blobs the writer never uploaded. */
	readonly blobHolders = new Map<string, Set<string>>();
	failures = new Map<string, { count: number; error: XRPCError }>();
	/** Spaces whose host is down, so the space reader can't read them. */
	readonly spacesDown = new Set<string>();
	/** Called after every public-repo write, the way HappyView's Jetstream consumer hears of it. */
	onRecord: (event: RecordEvent) => Promise<void> = async () => {};

	client(did: string): FakeRootClient {
		return new FakeRootClient(did, this);
	}

	/** Make the next `count` writes by `did` fail, with `error` (a PDS that's down, by default). */
	failWrites(did: string, count = 1, error = new XRPCError(502, 'UpstreamFailure')): void {
		this.failures.set(did, { count, error });
	}

	/** An account's public records of `collection`, as HappyView reads them in a backfill. */
	listed(did: string, collection: string): RecordEvent[] {
		return this.records
			.entries()
			.filter(([key]) => key.startsWith(`${did}|${collection}|`))
			.map(([, { uri, cid, value }]) => ({ did, collection, rkey: rkeyOf(uri), cid, record: value }))
			.toArray();
	}

	spaceRecordsIn(space: string, repo?: string): StoredRecord[] {
		return this.spaceRecords
			.entries()
			.filter(([key]) => key.startsWith(`${space}|`) && (!repo || key.split('|')[1] === repo))
			.map(([, value]) => value)
			.toArray();
	}

	/** Throws BlobNotFound, as a PDS does, when `record` references a blob `did` doesn't hold. */
	assertBlobsHeld(did: string, record: JsonRecord): void {
		// Blob refs are the only `$link`s in the records these tests write.
		const missing = JSON.stringify(record)
			.matchAll(/"\$link":"([^"]+)"/g)
			.map(([, cid]) => cid)
			.find((cid) => !this.blobHolders.get(cid)?.has(did));

		if (missing) throw new XRPCError(400, 'BlobNotFound', `Could not find blob: ${missing}`);
	}

	/** Throws, as a PDS does, when a memberspace without public writes doesn't let `did` write. */
	assertCanWrite(did: string, space: string): void {
		const found = this.spaces.get(space);

		if (!found || found.policy.publicWrite) return;

		if (parseSpaceUri(space)?.authority === did || found.members.get(did)?.write) return;

		throw new XRPCError(403, 'Forbidden', `${did} can't write to ${space}`);
	}

	maybeFail(did: string): void {
		const failure = this.failures.get(did);

		if (failure && failure.count > 0) {
			failure.count -= 1;
			throw failure.error;
		}
	}
}

export class FakeRootClient implements RootRepoClient {
	constructor(
		readonly did: string,
		private readonly net: FakeNetwork
	) {}

	async createSpaceRecord(input: {
		space: string;
		collection: string;
		record: JsonRecord;
		rkey?: string;
	}): Promise<RecordRef> {
		this.net.maybeFail(this.did);
		const rkey = input.rkey ?? TID.nextStr();
		const key = `${input.space}|${this.did}|${input.collection}|${rkey}`;

		if (this.net.spaceRecords.has(key)) throw new XRPCError(400, 'RecordAlreadyExists');

		return this.writeSpace(key, input.space, input.collection, rkey, input.record);
	}

	async putSpaceRecord(input: {
		space: string;
		collection: string;
		rkey: string;
		record: JsonRecord;
	}): Promise<RecordRef> {
		this.net.maybeFail(this.did);
		const key = `${input.space}|${this.did}|${input.collection}|${input.rkey}`;

		return this.writeSpace(key, input.space, input.collection, input.rkey, input.record);
	}

	private async writeSpace(
		key: string,
		space: string,
		collection: string,
		rkey: string,
		record: JsonRecord
	): Promise<RecordRef> {
		// A PDS turns down a key that isn't one.
		if (!isValidRecordKey(rkey)) throw new XRPCError(400, 'InvalidRequest', 'Invalid record key');
		this.net.assertBlobsHeld(this.did, record);
		this.net.assertCanWrite(this.did, space);
		const uri = `${space}/${this.did}/${collection}/${rkey}`;
		const cid = await recordCid(record);
		this.net.spaceRecords.set(key, { uri, cid, value: structuredClone(record) });

		return { uri, cid };
	}

	async deleteSpaceRecord(input: { space: string; collection: string; rkey: string }): Promise<void> {
		this.net.maybeFail(this.did);
		this.net.spaceRecords.delete(`${input.space}|${this.did}|${input.collection}|${input.rkey}`);
	}

	/** Fails as a whole before writing anything, as the PDS does, checking each write against the ones before it. */
	async applySpaceWrites(space: string, writes: RepoWrite[]): Promise<void> {
		this.net.maybeFail(this.did);
		assertBatchSize(writes);
		this.net.assertCanWrite(this.did, space);

		if (parseSpaceUri(space)?.authority === this.did && !this.net.spaces.has(space))
			throw new XRPCError(400, 'SpaceNotFound', `${space} doesn't exist`);

		const key = (write: RepoWrite) => `${space}|${this.did}|${write.collection}|${write.rkey}`;

		const present = new Set(
			this.net.spaceRecords.keys().filter((stored) => stored.startsWith(`${space}|${this.did}|`))
		);

		for (const write of writes) {
			const exists = present.has(key(write));

			if (write.action === 'create' && exists) throw new XRPCError(400, 'RecordAlreadyExists', key(write));

			if (write.action !== 'create' && !exists) throw new XRPCError(400, 'RecordNotFound', key(write));

			if (write.action === 'delete') present.delete(key(write));
			else {
				this.net.assertBlobsHeld(this.did, write.record);
				present.add(key(write));
			}
		}

		for (const write of writes) {
			if (write.action === 'delete') this.net.spaceRecords.delete(key(write));
			else await this.writeSpace(key(write), space, write.collection, write.rkey, write.record);
		}
	}

	async getSpaceRecord(input: { space: string; repo: string; collection: string; rkey: string }) {
		return asRead(this.net.spaceRecords.get(`${input.space}|${input.repo}|${input.collection}|${input.rkey}`));
	}

	async listSpaceRecords(input: { space: string; repo: string; collection?: string }) {
		const records = this.net.spaceRecords
			.entries()
			.filter(([key]) => {
				const [space, repo, collection] = key.split('|');

				return space === input.space && repo === input.repo && (!input.collection || collection === input.collection);
			})
			.map(([key, value]) => {
				const [, , collection, rkey] = key.split('|');

				return { collection, rkey, cid: value.cid, value: currentSpaceUris(value.value) };
			})
			.toArray();

		return { records };
	}

	async uploadBlob(bytes: Uint8Array, mimeType: string): Promise<BlobJson> {
		const cid = await recordCid({ bytes: Buffer.from(bytes).toString('base64') });
		this.net.blobs.set(cid, { bytes, mimeType });
		this.net.blobHolders.set(cid, (this.net.blobHolders.get(cid) ?? new Set()).add(this.did));

		return { $type: 'blob', ref: { $link: cid }, mimeType, size: bytes.length };
	}

	async createSpace(input: { spaceType: string; skey: string; policy: MemberSpacePolicy }): Promise<string> {
		this.net.maybeFail(this.did);
		const uri = spaceUri(this.did, input.spaceType, input.skey);

		if (this.net.spaces.has(uri)) throw new XRPCError(400, 'SpaceAlreadyExists');
		this.net.spaces.set(uri, { uri, policy: structuredClone(input.policy), members: new Map() });

		return uri;
	}

	/** Like a PDS, answers only the space's owner, and anyone else as though it didn't exist. */
	async getSpace(space: string) {
		const found = this.net.spaces.get(space);

		if (!found || parseSpaceUri(space)?.authority !== this.did) return null;

		return { space: found.uri, policy: structuredClone(found.policy) };
	}

	/** Replaces the whole policy, as a PDS does. */
	async updateSpace(input: { space: string; policy: MemberSpacePolicy }): Promise<void> {
		this.owned(input.space).policy = structuredClone(input.policy);
	}

	/** The space, if this account owns it; a PDS lets only the owner manage a space. */
	private owned(space: string) {
		const found = this.net.spaces.get(space);

		if (!found) throw new XRPCError(404, 'SpaceNotFound');

		if (parseSpaceUri(space)?.authority !== this.did) throw new XRPCError(403, 'Forbidden');

		return found;
	}

	async deleteSpace(space: string): Promise<void> {
		this.owned(space);
		this.net.spaces.delete(space);

		for (const key of this.net.spaceRecords.keys()) if (key.startsWith(`${space}|`)) this.net.spaceRecords.delete(key);
	}

	async putMember(input: { space: string; did: string; read: boolean; write: boolean }): Promise<void> {
		this.net.maybeFail(this.did);
		this.owned(input.space).members.set(input.did, { read: input.read, write: input.write });
	}

	async removeMember(input: { space: string; did: string }): Promise<void> {
		this.net.maybeFail(this.did);
		this.owned(input.space).members.delete(input.did);
	}

	async listMembers(space: string) {
		const found = this.net.spaces.get(space);

		return found ? [...found.members.entries()].map(([did, access]) => ({ did, ...access })) : [];
	}

	async getDelegationToken(): Promise<string> {
		return 'fake-delegation-token';
	}

	/** An unsigned service token naming this account, `aud` and `lxm`, as a fake host reads one. */
	async getServiceAuth(aud: string, lxm: string): Promise<string> {
		const part = (value: Record<string, string>) => Buffer.from(JSON.stringify(value)).toString('base64url');

		return `${part({ alg: 'none' })}.${part({ iss: this.did, aud, lxm })}.`;
	}

	async listRecords(collection: string): Promise<StoredRecord[]> {
		const prefix = `${this.did}|${collection}|`;

		return this.net.records
			.entries()
			.filter(([key]) => key.startsWith(prefix))
			.map(([, value]) => asRead(value)!)
			.toArray();
	}

	/** The spaces of a type this account created or holds records in, as a PDS lists them. */
	async listSpaces(spaceType: string): Promise<string[]> {
		const spaces = new Set<string>();

		for (const key of this.net.spaceRecords.keys()) {
			const [space, repo] = key.split('|');

			if (repo === this.did && parseSpaceUri(space)?.type === spaceType) spaces.add(space);
		}

		for (const space of this.net.spaces.keys()) {
			const ref = parseSpaceUri(space);

			if (ref?.authority === this.did && ref.type === spaceType) spaces.add(space);
		}

		return [...spaces];
	}

	async putRecord(input: {
		collection: string;
		rkey: string;
		record: JsonRecord;
		swapRecord?: string | null;
	}): Promise<RecordRef> {
		this.net.maybeFail(this.did);
		this.net.assertBlobsHeld(this.did, input.record);
		const key = `${this.did}|${input.collection}|${input.rkey}`;
		const existing = this.net.records.get(key);

		if (input.swapRecord !== undefined && (existing?.cid ?? null) !== input.swapRecord) {
			throw new XRPCError(400, 'InvalidSwap');
		}

		const uri = `at://${this.did}/${input.collection}/${input.rkey}`;
		const cid = await recordCid(input.record);
		this.net.records.set(key, { uri, cid, value: structuredClone(input.record) });
		await this.net.onRecord({
			did: this.did,
			collection: input.collection,
			rkey: input.rkey,
			cid,
			record: input.record
		});

		return { uri, cid };
	}

	createRecord(input: { collection: string; record: JsonRecord }): Promise<RecordRef> {
		return this.putRecord({ ...input, rkey: TID.nextStr(), swapRecord: null });
	}

	async getRecord(input: { collection: string; rkey: string }) {
		return asRead(this.net.records.get(`${this.did}|${input.collection}|${input.rkey}`));
	}

	/** Fails as a whole before writing anything, as the PDS does. */
	async applyWrites(writes: RepoWrite[]): Promise<void> {
		this.net.maybeFail(this.did);
		assertBatchSize(writes);

		for (const write of writes) {
			const key = `${this.did}|${write.collection}|${write.rkey}`;

			if (write.action !== 'delete' && this.net.records.has(key) !== (write.action === 'update'))
				throw new XRPCError(400, 'InvalidRequest', `${write.action} of ${key}`);
		}

		for (const write of writes) {
			if (write.action === 'delete') await this.deleteRecord(write);
			else await this.putRecord(write);
		}
	}

	async deleteRecord(input: { collection: string; rkey: string }): Promise<void> {
		this.net.maybeFail(this.did);
		this.net.records.delete(`${this.did}|${input.collection}|${input.rkey}`);
		await this.net.onRecord({ did: this.did, collection: input.collection, rkey: input.rkey, cid: '', record: null });
	}
}
