import { describe, expect, it } from 'vitest';
import { memberSpacePolicy, recordCid } from '../atproto/repo-client';
import { FakeNetwork } from '../testing/fakes';
import { noting, type Written } from './written-records';

const ROOT = 'did:plc:root';

const NOTE = 'computer.localnetwork.note';

const record = (text: string) => ({ $type: NOTE, text });

const setUp = async () => {
	const net = new FakeNetwork();
	const root = net.client(ROOT);

	const space = await root.createSpace({
		spaceType: 'computer.localnetwork.test',
		skey: 'one',
		policy: memberSpacePolicy()
	});

	const written: Written[] = [];

	return { net, root, space, written, client: noting(root, written) };
};

describe('noting', () => {
	it('notes each record written, changed or deleted in a space', async () => {
		const { net, space, written, client } = await setUp();

		const created = await client.createSpaceRecord({ space, collection: NOTE, rkey: 'a', record: record('one') });
		await client.putSpaceRecord({ space, collection: NOTE, rkey: 'a', record: record('two') });
		await client.putSpaceRecord({ space, collection: NOTE, rkey: 'b', record: record('three') });
		await client.deleteSpaceRecord({ space, collection: NOTE, rkey: 'b' });
		await client.applySpaceWrites(space, [
			{ action: 'update', collection: NOTE, rkey: 'a', record: record('four') },
			{ action: 'delete', collection: NOTE, rkey: 'a' }
		]);

		const uri = (rkey: string) => `${space}/${ROOT}/${NOTE}/${rkey}`;
		expect(created.uri).toBe(uri('a'));
		expect(written).toEqual([
			{ record: uri('a'), cid: await recordCid(record('one')), action: 'create' },
			{ record: uri('a'), cid: await recordCid(record('two')), action: 'update' },
			{ record: uri('b'), cid: await recordCid(record('three')), action: 'create' },
			{ record: uri('b'), action: 'delete' },
			{ record: uri('a'), cid: await recordCid(record('four')), action: 'update' },
			{ record: uri('a'), action: 'delete' }
		]);
		expect(net.spaceRecordsIn(space)).toEqual([]);
	});

	it("notes each record written, changed or deleted in the root's own repo", async () => {
		const { net, written, client } = await setUp();

		const created = await client.createRecord({ collection: NOTE, record: record('one') });
		const rkey = created.uri.split('/').at(-1) ?? '';
		await client.putRecord({ collection: NOTE, rkey, record: record('two'), swapRecord: created.cid });
		await client.putRecord({ collection: NOTE, rkey: 'b', record: record('three'), swapRecord: null });
		await client.deleteRecord({ collection: NOTE, rkey: 'b' });
		await client.applyWrites([{ action: 'create', collection: NOTE, rkey: 'c', record: record('four') }]);

		const uri = (key: string) => `at://${ROOT}/${NOTE}/${key}`;
		expect(written).toEqual([
			{ record: uri(rkey), cid: await recordCid(record('one')), action: 'create' },
			{ record: uri(rkey), cid: await recordCid(record('two')), action: 'update' },
			{ record: uri('b'), cid: await recordCid(record('three')), action: 'create' },
			{ record: uri('b'), action: 'delete' },
			{ record: uri('c'), cid: await recordCid(record('four')), action: 'create' }
		]);
		expect([...net.records.values()].map((stored) => stored.value)).toEqual([record('two'), record('four')]);
	});

	it('passes everything else straight to the root without noting it', async () => {
		const { root, space, written, client } = await setUp();

		await root.putSpaceRecord({ space, collection: NOTE, rkey: 'a', record: record('kept') });
		await client.putMember({ space, did: 'did:plc:member', read: true, write: false });
		expect(await client.listMembers(space)).toEqual([{ did: 'did:plc:member', read: true, write: false }]);
		await client.removeMember({ space, did: 'did:plc:member' });
		expect(await client.listMembers(space)).toEqual([]);
		await client.updateSpace({ space, policy: memberSpacePolicy({ publicWrite: true }) });
		expect(await client.getSpace(space)).toEqual({ space, policy: memberSpacePolicy({ publicWrite: true }) });
		expect(await client.getDelegationToken(space)).toBe('fake-delegation-token');
		expect(await client.getServiceAuth('did:web:groups.test', 'lxm.test')).toBe(
			await root.getServiceAuth('did:web:groups.test', 'lxm.test')
		);
		expect(await client.getSpaceRecord({ space, repo: ROOT, collection: NOTE, rkey: 'a' })).toMatchObject({
			value: record('kept')
		});
		expect((await client.listSpaceRecords({ space, repo: ROOT })).records).toHaveLength(1);
		expect(await client.listSpaces('computer.localnetwork.test')).toEqual([space]);
		const blob = await client.uploadBlob(new Uint8Array([1]), 'image/png');
		expect(blob.mimeType).toBe('image/png');
		// Checks the wrapper passes reads on.
		// ast-grep-ignore: no-direct-pds-read
		expect(await client.getRecord({ collection: NOTE, rkey: 'none' })).toBeNull();
		const own = await root.createRecord({ collection: NOTE, record: record('own') });
		// ast-grep-ignore: no-direct-pds-read
		expect(await client.listRecords(NOTE)).toEqual([{ uri: own.uri, cid: own.cid, value: record('own') }]);

		const other = await client.createSpace({
			spaceType: 'computer.localnetwork.test',
			skey: 'two',
			policy: memberSpacePolicy()
		});

		await client.deleteSpace(other);
		expect(await client.getSpace(other)).toBeNull();
		expect(client.did).toBe(ROOT);
		expect(written).toEqual([]);
	});
});
