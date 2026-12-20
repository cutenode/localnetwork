import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { DEFAULT_ACCESS, type EpkFields } from '../../src/lib/epk.ts';
import { COLLECTION } from '../../src/lib/nsid.ts';
import { validateRecord } from '../../src/lib/server/atproto/lexicons.ts';
import { SpaceCredentialManager, XrpcResponseError } from '../../src/lib/server/atproto/credentials.ts';
import { AgentRootClient } from '../../src/lib/server/atproto/repo-client.ts';
import { epkRequestSpace, sharedSpace } from '../../src/lib/server/atproto/spaces.ts';
import { silentLogger } from '../../src/lib/server/logger.ts';
import { grantKey, type PressKit } from '../../src/lib/server/services/epk.ts';
import type { PerformerTeam } from '../../src/lib/types.ts';
import { TestNetwork } from './network.ts';

/** A 1x1 PNG. */
const PNG = Uint8Array.from(
	atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='),
	(char) => char.charCodeAt(0)
);

const listWritersOutput = z.object({ repos: z.array(z.object({ repo: z.string() })) });

const listRecordsOutput = z.object({ records: z.array(z.object({ value: z.record(z.string(), z.unknown()) })) });

const kit = (overrides: EpkFields = {}): EpkFields => ({
	title: 'Clubs',
	headline: 'Late rooms',
	access: DEFAULT_ACCESS,
	content: { bio: 'The long bio', techRider: '2x CDJ-3000' },
	...overrides
});

describe('shared press kits on a real atproto spaces network', () => {
	let net: TestNetwork;

	beforeAll(async () => {
		net = await TestNetwork.create(['ada', 'neon', 'remy', 'pat', 'lou', 'sol'], { admins: ['ada'] });
	});
	afterAll(async () => {
		await net?.close();
	});

	/**
	 * Every record of `collection` (or of any) that `name` can read in `space`, in anyone's repo, with a space credential
	 * minted for their own account, as any atproto client of theirs would get one.
	 */
	const readable = async (name: string, space: string, collection?: string) => {
		const credentials = new SpaceCredentialManager({
			source: async () => new AgentRootClient(net.user(name).did, net.user(name).agent),
			identity: net.app.identity,
			logger: silentLogger
		});

		const read = <T>(audience: string, nsid: string, params: Record<string, string>, schema: z.ZodType<T>) =>
			credentials.query({ space, service: net.pds.url, audience, nsid, params: { space, ...params }, schema });

		const { repos } = await read(net.rootDid, 'com.atproto.space.listWriters', {}, listWritersOutput);

		const pages = await Promise.all(
			repos.map(({ repo }) =>
				read(repo, 'com.atproto.space.listRecords', { repo, ...(collection && { collection }) }, listRecordsOutput)
			)
		);

		return pages.flatMap((page) => page.records.map((record) => record.value));
	};

	/** A press kit `name` publishes for `owned`. */
	const published = async (name: string, owned: PerformerTeam): Promise<PressKit> => {
		const maker = await net.viewer(name);
		const draft = await net.app.epks.drafts.save(maker, owned, { values: kit() });
		const result = await net.app.epks.drafts.publish(maker, owned, draft!.rkey);

		if (result.kind !== 'published') throw new Error('the draft conflicts');

		return { epk: result.epk, owner: owned };
	};

	const members = async (space: string) =>
		Object.fromEntries(
			(await (await net.app.core.root()).listMembers(space)).map(({ did, ...access }) => [did, access])
		);

	it('lets two managers draft, publish and share one press kit, which the root holds', async () => {
		const [neon, remy, pat] = [await net.viewer('neon'), await net.viewer('remy'), net.user('pat').did];
		let tide = await net.listedDj('neon', 'Neon Tide', 'ada', ['remy']);
		const { drafts } = net.app.epks;
		const photo = { image: await drafts.uploadPhoto(neon, PNG, 'image/png'), alt: 'Neon Tide' };
		const draft = await drafts.save(neon, tide, { values: kit({ photos: [photo] }) });
		const first = await drafts.publish(neon, tide, draft!.rkey);

		if (first.kind !== 'published') throw new Error('the first draft conflicts');
		const { epk } = first;
		const root = await net.app.core.root();

		expect((await root.getRecord({ collection: COLLECTION.epk, rkey: epk.rkey }))?.value).toMatchObject({
			performer: tide.uri,
			title: 'Clubs',
			photos: [{ alt: 'Neon Tide' }]
		});
		// The photo now lives in the root's repo, so it outlasts its uploader leaving the DJ's space.
		expect((await net.app.core.fetchBlob!(net.rootDid, photo.image.ref.$link, 1_000_000)).bytes).toEqual(PNG);
		expect(await members(tide.draftSpace!)).toEqual({
			[neon.did]: { read: true, write: true },
			[remy.did]: { read: true, write: true }
		});
		expect(await members(epk.space)).toEqual({
			[neon.did]: { read: true, write: false },
			[remy.did]: { read: true, write: false }
		});

		// Both open the press kit as published, so each draft saves over that version.
		await drafts.save(remy, tide, {
			rkey: epk.rkey,
			cid: epk.cid,
			values: kit({ photos: [photo], headline: "Remy's headline" })
		});
		await drafts.save(neon, tide, {
			rkey: epk.rkey,
			cid: epk.cid,
			values: kit({
				photos: [photo],
				headline: "Neon's headline",
				content: { bio: 'A newer bio', techRider: '2x CDJ-3000' }
			})
		});
		expect((await drafts.publish(remy, tide, epk.rkey)).kind).toBe('published');
		expect((await net.app.epks.dashboard(tide)).kits[0].drafts.map((entry) => entry.status)).toEqual(['behind']);

		const conflict = await drafts.publish(neon, tide, epk.rkey);
		expect(conflict).toMatchObject({
			kind: 'conflict',
			conflicts: [{ field: 'headline', published: "Remy's headline" }]
		});
		const last = await drafts.publish(neon, tide, epk.rkey, { overwrite: ['headline'] });
		expect(last).toMatchObject({ kind: 'published', epk: { record: { headline: "Neon's headline" } } });
		expect(await net.app.epks.content(epk)).toMatchObject({ bio: 'A newer bio', techRider: '2x CDJ-3000' });

		// The manager who didn't make it shares it, and the root writes the grant.
		const shared: PressKit = { epk, owner: tide };
		await net.app.epks.invite(remy, shared, 'pat.test');
		expect(await members(epk.space)).toMatchObject({ [pat]: { read: true, write: false } });

		const grant = await root.getSpaceRecord({
			space: epkRequestSpace(net.rootDid, tide.key!),
			repo: net.rootDid,
			collection: COLLECTION.epkGrant,
			rkey: grantKey(epk.rkey, pat)
		});

		expect(grant?.value).toMatchObject({ subject: pat, epk: epk.uri, via: 'invited' });
		expect(await net.app.epks.accessState(shared, await net.viewer('pat'))).toMatchObject({ kind: 'granted' });

		await net.app.sharedSpaces.removePerson(
			await net.viewer('ada'),
			sharedSpace(net.rootDid, 'performer', tide.key!),
			remy.did
		);
		tide = (await net.app.teams.byUri(tide.uri))!;
		expect(await members(tide.draftSpace!)).toEqual({ [neon.did]: { read: true, write: true } });
		expect(await members(epk.space)).toEqual({
			[neon.did]: { read: true, write: false },
			[pat]: { read: true, write: false }
		});
	});

	it('keeps every request from the people let into the press kit, and from everyone else who asks', async () => {
		const [sol, pat, lou] = [await net.viewer('sol'), await net.viewer('pat'), await net.viewer('lou')];
		const shared = await published('sol', await net.listedDj('sol', 'Low Light', 'ada'));
		const requests = epkRequestSpace(net.rootDid, shared.owner.key!);

		await net.app.epks.request(pat, shared, { message: 'Pat asking' });
		const [asked] = await net.app.epks.requests(shared.epk);
		await net.app.epks.decide(sol, shared, asked.uri, 'approve');
		await net.app.epks.request(lou, shared, { message: "Lou's rates, just for the managers" });
		await net.app.epks.invite(sol, shared, 'remy.test');

		// Pat, let in, reads the private part with their own credential, and nothing else in its space: no request, Lou's
		// or their own, and no grant, Remy's or their own.
		expect(await readable('pat', shared.epk.space)).toMatchObject([
			{ $type: COLLECTION.epkContent, bio: 'The long bio' }
		]);
		expect(await readable('pat', shared.epk.space, COLLECTION.epkGrant)).toEqual([]);
		// Nor can they, or Lou, read the space the requests are in: only the DJ and their managers can.
		await expect(readable('pat', requests, COLLECTION.epkRequest)).rejects.toBeInstanceOf(XrpcResponseError);
		await expect(readable('lou', requests, COLLECTION.epkRequest)).rejects.toBeInstanceOf(XrpcResponseError);
		expect(
			(await readable('sol', requests, COLLECTION.epkRequest)).map((value) => String(value.message)).sort()
		).toEqual(["Lou's rates, just for the managers", 'Pat asking'].sort());
		// They read who's let in there too, which the people let in can't.
		expect(
			(await readable('sol', requests, COLLECTION.epkGrant))
				.map((value) => `${String(value.subject)} ${String(value.via)}`)
				.sort()
		).toEqual([`${pat.did} approved`, `${net.user('remy').did} invited`].sort());
		await expect(readable('pat', requests, COLLECTION.epkGrant)).rejects.toBeInstanceOf(XrpcResponseError);
		expect(await members(requests)).toEqual({ [sol.did]: { read: true, write: false } });

		// Lou's PDS still takes a request written straight into the press kit's space, but its authority no longer counts
		// a writer who isn't a member, so nobody let in finds it there.
		await net.user('lou').client.createSpaceRecord({
			space: shared.epk.space,
			collection: COLLECTION.epkRequest,
			record: validateRecord(COLLECTION.epkRequest, { epk: shared.epk.uri, createdAt: new Date().toISOString() })
		});
		await net.pds.processAll();
		expect(await readable('pat', shared.epk.space, COLLECTION.epkRequest)).toEqual([]);
	});

	it("follows the PDS an account's DID document names to where it stores a blob, a few hops at most", async () => {
		// A PDS that sends getBlob to its storage, as Bluesky's send theirs to R2, and one that never stops sending it on.
		const pds = createServer((request, response) => {
			if (request.url?.startsWith('/xrpc/com.atproto.sync.getBlob?did=did%3Aplc%3Aloops'))
				response.writeHead(302, { location: request.url });
			else if (request.url?.startsWith('/xrpc/com.atproto.sync.getBlob'))
				response.writeHead(307, { location: '/storage' });
			response.end(PNG);
		});

		await once(pds.listen(0, '127.0.0.1'), 'listening');
		// SAFETY: a server listening on a TCP port reports an AddressInfo.
		const { port } = pds.address() as AddressInfo;
		const resolve = net.app.identity.resolve.bind(net.app.identity);

		const hosted = (did: string) => ({
			did,
			handle: null,
			pds: `http://127.0.0.1:${port}`,
			signingKey: '',
			kemKey: null
		});

		const spy = vi
			.spyOn(net.app.identity, 'resolve')
			.mockImplementation(async (asked, forceRefresh) =>
				['did:plc:stores', 'did:plc:loops'].includes(asked) ? hosted(asked) : resolve(asked, forceRefresh)
			);

		try {
			expect((await net.app.core.fetchBlob!('did:plc:stores', 'bafkreigh2akiscaildc', 1_000_000)).bytes).toEqual(
				new Uint8Array(PNG)
			);
			await expect(net.app.core.fetchBlob!('did:plc:loops', 'bafkreigh2akiscaildc', 1_000_000)).rejects.toThrow(
				'getBlob bafkreigh2akiscaildc: more than 3 redirects'
			);
		} finally {
			spy.mockRestore();
			await new Promise((done) => pds.close(done));
		}
	});
});
