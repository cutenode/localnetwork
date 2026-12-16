import { asDid, AtpAgent } from '@atproto/api';
import { TID } from '@atproto/common-web';
import { mockNetworkUtilities, TestPds, TestPlc } from '@atproto/dev-env';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
	INDUSTRY_SPACE,
	jsonObject,
	type MovedMixes,
	moveProjects,
	type MoveSources,
	PROJECT,
	PROJECT_DETAILS
} from '../../scripts/lib/move-projects.ts';
import { pdsBlob } from '../../scripts/lib/pds-blob.ts';
import { readOnlyFetch } from '../../scripts/lib/read-only-fetch.ts';
import { COLLECTION, SPACE_TYPE } from '../../src/lib/nsid.ts';
import { publishLexicons } from '../../src/lib/server/atproto/lexicons.ts';
import { AgentRepoClient, AgentRootClient, memberSpacePolicy } from '../../src/lib/server/atproto/repo-client.ts';
import { plannerSpace, spaceUri } from '../../src/lib/server/atproto/spaces.ts';

const AT = '2026-11-01T00:00:00.000Z';

const RKEY = '3kproject';

const TRACKLIST = '{"tracks":[]}';

/** The move against a real PDS, whose rules about sessions, spaces and blobs the fake network doesn't have. */
describe('moving projects', () => {
	let plc: TestPlc;
	let pds: TestPds;
	let root: string;
	let dj: string;
	let saved: MovedMixes[];

	/** A session for `handle`, whose fetch may be held to reading. */
	const signIn = async (handle: string, password = 'a-password', fetch = globalThis.fetch) => {
		const agent = new AtpAgent({ service: pds.url, fetch });
		await agent.login({ identifier: handle, password });

		return agent;
	};

	/** Two accounts' records, as the site and HappyView would have them: read straight from their repos. */
	const sources = async (fetch = globalThis.fetch, djPassword = 'a-password'): Promise<MoveSources> => {
		const reader = new AgentRootClient(root, await signIn('localnetwork.test'));
		const djReader = new AgentRootClient(dj, await signIn('neon.test'));
		const rootAgent = await signIn('localnetwork.test', 'a-password', fetch);

		return {
			root: new AgentRootClient(root, rootAgent),
			sessions: new Map([[dj, new AgentRepoClient(dj, await signIn('neon.test', djPassword, fetch))]]),
			spaceRecords: async (space) => {
				if (!(await reader.getSpace(space))) return [];
				const { records } = await reader.listSpaceRecords({ space, repo: root });

				return records.map((record) => ({ ...record, repo: root }));
			},
			publicRecords: async (collection) => {
				const found = [];

				for (const client of [reader, djReader])
					// The test's own network, standing in for HappyView.
					for (const { uri, value } of await client.listRecords(collection))
						found.push({ did: client.did, collection, rkey: uri.slice(uri.lastIndexOf('/') + 1), value });

				return found;
			},
			now: () => '2026-11-23T00:00:00.000Z',
			newKey: () => TID.nextStr(),
			rootBlob: (cid) => pdsBlob(pds.url, root, cid),
			spaceBlob: () => Promise.reject(new Error('no draft here has photos')),
			saveMixes: async (mixes) => {
				saved.push(mixes);
			}
		};
	};

	const heads = async () => {
		const agent = await signIn('localnetwork.test');

		return Promise.all([root, dj].map(async (did) => (await agent.com.atproto.sync.getLatestCommit({ did })).data.rev));
	};

	beforeAll(async () => {
		plc = await TestPlc.create({});
		pds = await TestPds.create({ didPlcUrl: plc.url, inviteRequired: false });
		mockNetworkUtilities([pds]);
		saved = [];

		const account = async (handle: string) => {
			const agent = new AtpAgent({ service: pds.url });
			await agent.createAccount({ handle, email: `${handle}@example.test`, password: 'a-password' });

			return agent;
		};

		const rootAgent = await account('localnetwork.test');
		const djAgent = await account('neon.test');
		root = rootAgent.assertDid;
		dj = djAgent.assertDid;
		pds.ctx.cfg.lexicon.didAuthority = asDid(root);
		await publishLexicons(rootAgent);

		const rootClient = new AgentRootClient(root, rootAgent);
		const djClient = new AgentRepoClient(dj, djAgent);

		for (const spaceType of [SPACE_TYPE.moderation, INDUSTRY_SPACE])
			await rootClient.createSpace({ spaceType, skey: 'main', policy: memberSpacePolicy() });
		await rootClient.putSpaceRecord({
			space: spaceUri(root, INDUSTRY_SPACE, 'main'),
			collection: PROJECT_DETAILS,
			rkey: RKEY,
			record: {
				$type: PROJECT_DETAILS,
				project: `at://${root}/${PROJECT}/${RKEY}`,
				details: { bookingEmail: 'book@dj.test' },
				updatedAt: AT
			}
		});
		await rootClient.putRecord({
			collection: PROJECT,
			rkey: RKEY,
			record: jsonObject.parse({
				$type: PROJECT,
				slug: 'neon-tide',
				profile: {
					name: 'Neon Tide',
					kind: 'solo',
					genres: ['techno'],
					location: { city: 'Berlin', country: 'DE' },
					fee: { tier: 'established', currency: 'EUR', minAmount: 400 },
					mixes: [
						{
							title: 'Late Room',
							url: 'https://soundcloud.com/neon/late-room',
							tracklist: await rootClient.uploadBlob(new TextEncoder().encode(TRACKLIST), 'application/json')
						}
					]
				},
				managers: [dj],
				status: 'active',
				createdBy: dj,
				createdAt: AT,
				updatedAt: AT
			})
		});

		await djClient.putRecord({
			collection: COLLECTION.profile,
			rkey: 'self',
			record: {
				$type: COLLECTION.profile,
				basics: { name: 'Neon' },
				performer: { genres: ['techno'] },
				createdAt: AT,
				updatedAt: AT
			}
		});
		await djClient.createSpace({ spaceType: SPACE_TYPE.planner, skey: 'self', policy: memberSpacePolicy() });
		await djClient.putSpaceRecord({
			space: plannerSpace(dj),
			collection: COLLECTION.plannerShow,
			rkey: '3kplan',
			record: {
				$type: COLLECTION.plannerShow,
				details: { title: 'Warehouse night' },
				lineup: [],
				createdAt: AT
			}
		});
	});

	afterAll(async () => {
		await pds.close();
		await plc.close();
	});

	it('plans the move on a dry run held to reading, and writes nothing', async () => {
		const before = await heads();

		const { moves, written } = await moveProjects(await sources(readOnlyFetch(globalThis.fetch)), { apply: false });

		expect(written).toBe(0);
		expect(moves).toMatchObject([{ slug: 'neon-tide', dj }]);
		expect(moves[0].steps.length).toBeGreaterThan(5);
		expect(await heads()).toEqual(before);
		expect(saved).toEqual([]);
	});

	it("lists the planner of someone who gave an app password, which can't open spaces", async () => {
		const { data } = await (await signIn('neon.test')).com.atproto.server.createAppPassword({ name: 'move' });

		const { moves } = await moveProjects(await sources(globalThis.fetch, data.password), { apply: false });

		expect(moves[0].leftovers).toEqual(
			expect.arrayContaining([expect.stringMatching(new RegExp(`^${dj}'s planner: couldn't be read`))])
		);
	});

	it('moves it, keeping the tracklist its PDS then drops, and finds nothing left to do', async () => {
		const { moves } = await moveProjects(await sources(), { apply: true });
		await pds.processAll();
		const agent = await signIn('localnetwork.test');
		const client = new AgentRootClient(root, agent);
		const [space] = await client.listSpaces(SPACE_TYPE.performer);

		expect(space).toBe(spaceUri(root, SPACE_TYPE.performer, moves[0].skey));
		expect(
			await client.getSpaceRecord({ space, repo: root, collection: COLLECTION.performer, rkey: 'self' })
		).toMatchObject({ value: { formerly: [moves[0].uri] } });
		expect(await client.listMembers(space)).toEqual([expect.objectContaining({ did: dj })]);
		expect(await client.listRecords(PROJECT)).toEqual([]);

		const [[cid, bytes]] = Object.entries(saved[0][moves[0].uri].blobs);
		expect(Buffer.from(bytes, 'base64').toString()).toBe(TRACKLIST);
		await expect(pdsBlob(pds.url, root, cid)).rejects.toThrow(`couldn't read blob ${cid}: HTTP 400`);

		const before = await heads();
		expect(await moveProjects(await sources(), { apply: true })).toMatchObject({ moves: [], written: 0 });
		expect(await heads()).toEqual(before);
	});
});
