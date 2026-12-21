import { publicRecordUri, spaceRecordUri } from '../atproto/spaces';
import { recordCid, type RepoWrite, type RootRepoClient } from '../atproto/repo-client';
import type { AttributionWrite } from './attributions';

/** A record written, changed or deleted, as its attribution names it. */
export type Written = Pick<AttributionWrite, 'record' | 'cid' | 'action'>;

/**
 * `root`, noting in `written` every record it writes, changes or deletes, in a space or its own repo, so whoever the
 * writes were for can be attributed them after. Everything else goes straight to `root`.
 */
export function noting(root: RootRepoClient, written: Written[]): RootRepoClient {
	const { did } = root;

	const each = async (uri: (write: RepoWrite) => string, writes: RepoWrite[]) => {
		for (const write of writes)
			written.push({
				record: uri(write),
				action: write.action,
				...(write.action !== 'delete' && { cid: await recordCid(write.record) })
			});
	};

	return {
		did,
		getSpaceRecord: (input) => root.getSpaceRecord(input),
		listSpaceRecords: (input) => root.listSpaceRecords(input),
		uploadBlob: (bytes, mimeType) => root.uploadBlob(bytes, mimeType),
		getRecord: (input) => root.getRecord(input),
		createSpace: (input) => root.createSpace(input),
		getSpace: (space) => root.getSpace(space),
		deleteSpace: (space) => root.deleteSpace(space),
		putMember: (input) => root.putMember(input),
		removeMember: (input) => root.removeMember(input),
		listMembers: (space) => root.listMembers(space),
		updateSpace: (input) => root.updateSpace(input),
		getDelegationToken: (space) => root.getDelegationToken(space),
		getServiceAuth: (aud, lxm) => root.getServiceAuth(aud, lxm),
		listSpaces: (spaceType) => root.listSpaces(spaceType),
		// Passed straight on because RootRepoClient has it. Nothing that writes through this client reads with it.
		// ast-grep-ignore: no-direct-pds-read
		listRecords: (collection) => root.listRecords(collection),

		async createSpaceRecord(input) {
			const ref = await root.createSpaceRecord(input);
			written.push({ record: ref.uri, cid: ref.cid, action: 'create' });

			return ref;
		},
		async putSpaceRecord(input) {
			const { space, collection, rkey } = input;
			const existed = !!(await root.getSpaceRecord({ space, repo: did, collection, rkey }));
			const ref = await root.putSpaceRecord(input);
			written.push({ record: ref.uri, cid: ref.cid, action: existed ? 'update' : 'create' });

			return ref;
		},
		async deleteSpaceRecord(input) {
			await root.deleteSpaceRecord(input);
			written.push({ record: spaceRecordUri(input.space, did, input.collection, input.rkey), action: 'delete' });
		},
		async applySpaceWrites(space, writes) {
			await root.applySpaceWrites(space, writes);
			await each((write) => spaceRecordUri(space, did, write.collection, write.rkey), writes);
		},
		async createRecord(input) {
			const ref = await root.createRecord(input);
			written.push({ record: ref.uri, cid: ref.cid, action: 'create' });

			return ref;
		},
		// Over a version it changes the record; without one, it's taken to make it.
		async putRecord(input) {
			const ref = await root.putRecord(input);
			written.push({ record: ref.uri, cid: ref.cid, action: input.swapRecord ? 'update' : 'create' });

			return ref;
		},
		async deleteRecord(input) {
			await root.deleteRecord(input);
			written.push({ record: publicRecordUri(did, input.collection, input.rkey), action: 'delete' });
		},
		async applyWrites(writes) {
			await root.applyWrites(writes);
			await each((write) => publicRecordUri(did, write.collection, write.rkey), writes);
		}
	};
}
