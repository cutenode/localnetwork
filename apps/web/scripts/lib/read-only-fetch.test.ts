import { AtpAgent } from '@atproto/api';
import { beforeEach, expect, it } from 'vitest';
import { AgentRootClient, memberSpacePolicy } from '../../src/lib/server/atproto/repo-client.ts';
import { sharedSpace } from '../../src/lib/server/atproto/spaces.ts';
import { readOnlyFetch } from './read-only-fetch.ts';

const ROOT = 'did:plc:root';

const SPACE = sharedSpace(ROOT, 'performer', '3kspace');

/** Every request that reached the PDS, by method and NSID. */
let sent: string[];

let client: AgentRootClient;

const pds = async (input: RequestInfo | URL, init?: RequestInit) => {
	const request = new Request(input, init);
	const nsid = new URL(request.url).pathname.replace('/xrpc/', '');
	sent.push(`${request.method} ${nsid}`);

	if (nsid.endsWith('createSession'))
		return Response.json({ did: ROOT, handle: 'root.test', accessJwt: 'a.b.c', refreshJwt: 'a.b.c', active: true });

	return Response.json(nsid.endsWith('listRecords') ? { records: [] } : { token: 't' });
};

beforeEach(async () => {
	sent = [];
	const agent = new AtpAgent({ service: 'https://pds.test', fetch: readOnlyFetch(pds) });
	await agent.login({ identifier: ROOT, password: 'secret' });
	client = new AgentRootClient(ROOT, agent);
});

it('signs in and reads, a token to read a space with included', async () => {
	expect(await client.listRecords('computer.localnetwork.project')).toEqual([]);
	await client.getDelegationToken(SPACE);

	expect(sent).toEqual([
		'POST com.atproto.server.createSession',
		'GET com.atproto.repo.listRecords',
		'GET com.atproto.space.getDelegationToken'
	]);
});

it.each([
	['a record', () => client.putRecord({ collection: 'a.b.c', rkey: 'self', record: { $type: 'a.b.c' } })],
	['a delete', () => client.deleteRecord({ collection: 'a.b.c', rkey: 'self' })],
	['a batch', () => client.applyWrites([{ action: 'delete', collection: 'a.b.c', rkey: 'self' }])],
	['a blob', () => client.uploadBlob(new Uint8Array([1]), 'image/png')],
	['a space', () => client.createSpace({ spaceType: 'a.b.c', skey: '3k', policy: memberSpacePolicy() })],
	['a space record', () => client.putSpaceRecord({ space: SPACE, collection: 'a.b.c', rkey: 'self', record: {} })],
	['a member', () => client.putMember({ space: SPACE, did: ROOT, read: true, write: true })]
])('never sends %s', async (_what, write) => {
	await expect(write()).rejects.toThrow(/a dry run writes nothing/);
	expect(sent).toEqual(['POST com.atproto.server.createSession']);
});
