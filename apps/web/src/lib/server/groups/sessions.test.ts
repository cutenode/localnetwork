import { TokenRevokedError } from '@atproto/oauth-client-node';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { COLLECTION, SPACE_TYPE } from '#lib/nsid.ts';
import { ForbiddenError } from '../core';
import { silentLogger } from '../logger';
import { createTestServices, ROOT } from '../testing/core';
import { FakeGroupHost } from '../testing/group-host';
import { SpaceNotFoundError, SpaceUnavailableError } from '../sync/space-reader';
import { type GroupClient, GroupDisconnectedError, GroupInactiveError, GroupSessions } from './sessions';
import { spaceUri } from '../atproto/spaces';

const GROUP = 'did:plc:actgroup';

const ADA = 'did:plc:ada';

const BO = 'did:plc:bo';

const ADMIN = 'did:plc:admin';

let t: Awaited<ReturnType<typeof createTestServices>>;

let host: FakeGroupHost;

let groups: GroupSessions;

/** What restoring the group's session does: gives its client, or throws as a revoked or unreachable one does. */
let restore: (group: string) => Promise<GroupClient>;

/** What Local Network's bot gets when it approves its sign-in as a group: the scope granted. */
let approve: (group: string, kind: string) => Promise<string>;

/** Whether pauseGroupReads is on. */
let paused: boolean;

/** The group sessions over the test's database and host, as a server starting up makes them. */
const sessions = () =>
	new GroupSessions({
		db: t.db,
		logger: silentLogger,
		identity: host.identity,
		audit: t.audit,
		rootDid: ROOT,
		client: (group) => restore(group),
		approve: async (group, kind) => approve(group, kind),
		paused: async () => paused,
		accountStatus: async (group) => t.accountStatus.get(group) ?? 'active'
	});

beforeEach(async () => {
	t = await createTestServices({ admins: [ADMIN] });
	host = new FakeGroupHost();
	restore = async (group) => t.net.client(group);
	approve = async () => 'atproto';
	paused = false;

	groups = sessions();

	// Ada manages the act, and Bo is in it.
	await host.setMember(GROUP, ADA, ['member', 'manager']);
	await host.setMember(GROUP, BO, ['member']);
	const space = await host.space(GROUP, SPACE_TYPE.performer);
	const role = (capabilities: string[]) => ({ $type: COLLECTION.role, capabilities });
	await space.put(GROUP, COLLECTION.role, 'member', role(['page.edit']));
	// A party's capability, which an act's role can't hand out.
	await space.put(
		GROUP,
		COLLECTION.role,
		'manager',
		role(['shows.manage', 'bookings.send', 'presskits.manage', 'people.manage'])
	);
});

afterEach(async () => {
	await t.audit.idle();
	await t.db.destroy();
});

const connect = async (by = ADA) =>
	groups.connect({ group: GROUP, kind: 'performer', actor: await t.viewer(by), scope: 'atproto' });

/** Writes a show to the group's repo through its session for `did`, as an act's page would. */
const announce = async (did: string) =>
	groups.write(
		await t.viewer(did),
		GROUP,
		'shows.manage',
		{ action: 'show.save', subject: GROUP, subjectKind: 'show', summary: 'Announced a show' },
		(client) => client.createRecord({ collection: COLLECTION.show, record: { $type: COLLECTION.show } })
	);

const entries = async (action: string) => {
	await t.audit.idle();

	return t.db
		.selectFrom('auditEntry')
		.select(['actorDid', 'actorRole', 'details'])
		.where('action', '=', action)
		.execute();
};

describe('GroupSessions', () => {
	it('keeps the session a group granted, and logs who linked it', async () => {
		expect(await groups.connection(GROUP)).toBe('none');

		await connect();

		expect(await groups.connection(GROUP)).toBe('connected');
		expect(await entries('group.connect')).toEqual([
			{ actorDid: ADA, actorRole: 'member', details: JSON.stringify({ kind: 'performer', scope: 'atproto' }) }
		]);
	});

	it("reads a member's capabilities as the union of their roles' sets, kept to what an act offers", async () => {
		await connect();

		expect(await groups.capabilities(GROUP, ADA)).toEqual([
			'page.edit',
			'people.manage',
			'presskits.manage',
			'shows.manage'
		]);
		expect(await groups.capabilities(GROUP, BO)).toEqual(['page.edit']);
		expect(await groups.capabilities(GROUP, 'did:plc:stranger')).toEqual([]);
	});

	it('counts a role with no capability set as none, and a membership that is not one as no roles', async () => {
		await connect();
		await host.setMember(GROUP, BO, ['member', 'door']);
		await (await host.space(GROUP, 'org.atgrp.members')).put(GROUP, 'org.atgrp.membership', ADA, { roles: 'manager' });

		expect(await groups.capabilities(GROUP, BO)).toEqual(['page.edit']);
		expect(await groups.capabilities(GROUP, ADA)).toEqual([]);
	});

	it("links a group through its bot's approval, refusing a kind change before approving anything", async () => {
		const asked: string[] = [];
		approve = async (group, kind) => {
			asked.push(`${group} ${kind}`);

			return 'atproto granted';
		};

		await groups.link({ group: GROUP, kind: 'performer', actor: await t.viewer(ADA) });
		await expect(groups.link({ group: GROUP, kind: 'party', actor: await t.viewer(BO) })).rejects.toThrow(
			ForbiddenError
		);

		expect(asked).toEqual([`${GROUP} performer`]);
		expect(await groups.connection(GROUP)).toBe('connected');
		expect(await entries('group.connect')).toEqual([
			{ actorDid: ADA, actorRole: 'member', details: JSON.stringify({ kind: 'performer', scope: 'atproto granted' }) }
		]);
	});

	it("lets only staff change a group's kind once it's linked", async () => {
		await connect();

		const party = async (by: string) =>
			groups.connect({ group: GROUP, kind: 'party', actor: await t.viewer(by), scope: 'atproto' });

		await expect(party(ADA)).rejects.toThrow(ForbiddenError);
		await connect(BO);
		expect(await groups.capabilities(GROUP, ADA)).toContain('people.manage');

		await party(ADMIN);
		// Local Network's party space under the group has no role sets yet, so its members can do nothing there.
		await host.space(GROUP, SPACE_TYPE.party);
		expect(await groups.capabilities(GROUP, BO)).toEqual([]);
	});

	it('writes for a member who holds the capability, and refuses one who does not', async () => {
		await connect();

		await expect(announce(BO)).rejects.toThrow(ForbiddenError);
		expect(t.net.listed(GROUP, COLLECTION.show)).toEqual([]);

		await announce(ADA);

		expect(t.net.listed(GROUP, COLLECTION.show)).toHaveLength(1);
		expect(await entries('show.save')).toEqual([
			{ actorDid: ADA, actorRole: 'member', details: JSON.stringify({ group: GROUP }) }
		]);
	});

	it('lets staff act on a group through the same session, logged as staff', async () => {
		await connect();

		await announce(ADMIN);

		expect(t.net.listed(GROUP, COLLECTION.show)).toHaveLength(1);
		expect(await entries('show.save')).toEqual([
			{ actorDid: ADMIN, actorRole: 'admin', details: JSON.stringify({ group: GROUP }) }
		]);
	});

	it("treats a group whose account isn't active as a person's: shown inactive, nothing of it read or written", async () => {
		await connect();
		// A read before the account went inactive leaves a credential in hand.
		expect(await groups.capabilities(GROUP, BO)).toEqual(['page.edit']);
		t.accountStatus.set(GROUP, 'deactivated');

		expect(await groups.connection(GROUP)).toBe('inactive');
		expect(await groups.connectedKind(GROUP)).toBeNull();
		await expect(groups.capabilities(GROUP, BO)).rejects.toThrow(GroupInactiveError);
		await expect(groups.read(GROUP, SPACE_TYPE.performer, COLLECTION.role, 'member')).rejects.toThrow(
			GroupInactiveError
		);
		await expect(groups.changes({ space: spaceUri(GROUP, SPACE_TYPE.performer, 'self'), repo: GROUP })).rejects.toThrow(
			GroupInactiveError
		);
		await expect(announce(ADMIN)).rejects.toThrow(GroupInactiveError);
		expect(t.net.listed(GROUP, COLLECTION.show)).toEqual([]);

		// One whose session also ended still reads as inactive, the way its pages say it.
		await t.db.updateTable('groupSession').set({ endedAt: new Date().toISOString() }).execute();
		t.accountStatus.set(GROUP, 'takendown');
		expect(await groups.connection(GROUP)).toBe('inactive');

		await connect();
		t.accountStatus.set(GROUP, 'active');
		expect(await groups.connection(GROUP)).toBe('connected');
		await announce(ADA);
		expect(t.net.listed(GROUP, COLLECTION.show)).toHaveLength(1);
	});

	it('refuses writes for a group that never granted a session', async () => {
		await expect(announce(ADA)).rejects.toThrow(GroupDisconnectedError);
		await expect(groups.capabilities(GROUP, ADA)).rejects.toThrow(GroupDisconnectedError);
	});

	it('shows a session the group ended as disconnected, and refuses writes until it grants one again', async () => {
		await connect();
		restore = async (group) => {
			throw new TokenRevokedError(group);
		};

		await expect(announce(ADA)).rejects.toThrow(GroupDisconnectedError);
		await expect(announce(ADMIN)).rejects.toThrow(GroupDisconnectedError);

		expect(await groups.connection(GROUP)).toBe('disconnected');
		expect(t.net.listed(GROUP, COLLECTION.show)).toEqual([]);
		expect(await entries('group.disconnect')).toEqual([{ actorDid: ROOT, actorRole: 'system', details: null }]);

		restore = async (group) => t.net.client(group);
		await connect(BO);

		expect(await groups.connection(GROUP)).toBe('connected');
		await announce(ADA);
		expect(t.net.listed(GROUP, COLLECTION.show)).toHaveLength(1);
	});

	it('notices a session that ends while reading what a member can do, before or inside the space read', async () => {
		await connect();
		restore = async (group) => {
			const client = t.net.client(group);
			client.getDelegationToken = async () => {
				throw new TokenRevokedError(group);
			};

			return client;
		};

		await expect(groups.capabilities(GROUP, ADA)).rejects.toThrow(GroupDisconnectedError);
		expect(await groups.connection(GROUP)).toBe('disconnected');

		restore = async (group) => t.net.client(group);
		await connect(BO);
		restore = async (group) => {
			throw new TokenRevokedError(group);
		};

		await expect(sessions().capabilities(GROUP, ADA)).rejects.toThrow(GroupDisconnectedError);
		expect(await entries('group.disconnect')).toHaveLength(2);
	});

	it('notices a session that ends during a write', async () => {
		await connect();
		restore = async (group) => {
			const client = t.net.client(group);
			client.createRecord = async () => {
				throw new TokenRevokedError(group);
			};

			return client;
		};

		await expect(announce(ADA)).rejects.toThrow(GroupDisconnectedError);
		expect(await groups.connection(GROUP)).toBe('disconnected');
	});

	it('logs a session two writes found ended at once only once', async () => {
		await connect();
		restore = async (group) => {
			throw new TokenRevokedError(group);
		};

		const both = await Promise.allSettled([announce(ADA), announce(BO)]);

		expect(both.map((settled) => settled.status)).toEqual(['rejected', 'rejected']);
		expect(await entries('group.disconnect')).toHaveLength(1);
	});

	it('reads no capabilities from a space the group has written nothing to, and passes on any other refusal', async () => {
		await connect();
		await host.setMember(GROUP, BO, ['member']);
		await host.space(GROUP, SPACE_TYPE.party);
		await groups.connect({ group: GROUP, kind: 'party', actor: await t.viewer(ADMIN), scope: 'atproto' });

		const party = await host.space(GROUP, SPACE_TYPE.party);

		party.credentialError = 'SpaceNotFound';
		await expect(groups.capabilities(GROUP, BO)).rejects.toThrow(SpaceNotFoundError);

		party.credentialError = null;
		expect(await groups.capabilities(GROUP, BO)).toEqual([]);
	});

	it("keeps the session when the group's host is only unreachable", async () => {
		await connect();
		restore = async () => {
			throw new Error('fetch failed');
		};

		await expect(announce(ADA)).rejects.toThrow('fetch failed');
		expect(await groups.connection(GROUP)).toBe('connected');
	});

	describe('reading a group space', () => {
		const event = { $type: COLLECTION.event, name: 'Warehouse night' };

		/** Local Network's space under the act, with two events the group wrote in it. */
		const written = async () => {
			const space = await host.space(GROUP, SPACE_TYPE.performer);
			await space.put(GROUP, COLLECTION.event, 'one', event);
			await space.put(GROUP, COLLECTION.event, 'two', { ...event, name: 'Rooftop' });

			return space;
		};

		const ref = (rkey: string) => ({ space: spaceUri(GROUP, SPACE_TYPE.performer, 'self'), repo: GROUP, rkey });

		it("lists and gets its records from the group's host, through its session", async () => {
			await connect();
			await written();
			const { space } = ref('one');

			const listed = await groups.list({ space, collection: COLLECTION.event });
			const byName = listed.toSorted((a, b) => JSON.stringify(a.value).localeCompare(JSON.stringify(b.value)));

			expect(byName.map(({ repo, value }) => [repo, value])).toEqual([
				[GROUP, { ...event, name: 'Rooftop' }],
				[GROUP, event]
			]);
			expect((await groups.get({ ...ref('one'), collection: COLLECTION.event }))?.value).toEqual(event);
			expect(await groups.get({ ...ref('none'), collection: COLLECTION.event })).toBeNull();
		});

		it("asks the group's host nothing while pauseGroupReads is on, and reads again once it's off", async () => {
			await connect();
			const space = await written();
			const { space: uri } = ref('one');
			paused = true;

			await expect(groups.list({ space: uri, collection: COLLECTION.event })).rejects.toThrow(SpaceUnavailableError);
			await expect(groups.get({ ...ref('one'), collection: COLLECTION.event })).rejects.toThrow(SpaceUnavailableError);
			await expect(groups.capabilities(GROUP, ADA)).rejects.toThrow(SpaceUnavailableError);
			await expect(groups.changes({ space: uri, repo: GROUP })).rejects.toThrow(SpaceUnavailableError);
			expect(space.requests).toEqual([]);

			paused = false;

			expect(await groups.list({ space: uri, collection: COLLECTION.event })).toHaveLength(2);
		});

		it('refuses to read the space of a group with no session', async () => {
			await written();

			await expect(groups.list({ space: ref('one').space, collection: COLLECTION.event })).rejects.toThrow(
				GroupDisconnectedError
			);
		});

		it('refuses what is not a space URI, before asking whether reads are paused', async () => {
			await connect();
			paused = true;

			await expect(groups.list({ space: GROUP, collection: COLLECTION.event })).rejects.toThrow(
				`Not a space URI: ${GROUP}`
			);
		});

		it("says the space is unavailable when the group's host is down", async () => {
			await connect();
			const space = await written();
			space.repoError = 'InternalServerError';

			await expect(groups.get({ ...ref('one'), collection: COLLECTION.event })).rejects.toThrow(SpaceUnavailableError);
		});
	});
});
