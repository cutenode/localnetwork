import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SPACE_TYPE } from '#lib/nsid.ts';
import { spaceUri } from '../atproto/spaces';
import { silentLogger } from '../logger';
import { KINDS } from '../notifications/kinds';
import { createTestServices, ROOT } from '../testing/core';
import { FakeGroupHost, MEMBERS_SPACE, MEMBERSHIP } from '../testing/group-host';
import { groupNotices } from '../testing/group-notices';
import { type WrittenLine, writtenLog } from '../testing/written-log';
import { GroupNotices, type GroupUpdate, type ToldRecord } from './notices';
import type { GroupSessions } from './sessions';
import membership from './tellers/membership';

const GROUP = 'did:plc:actgroup';

const ADA = 'did:plc:ada';

const BO = 'did:plc:bo';

const MEMBERS = spaceUri(GROUP, MEMBERS_SPACE, 'self');

const WRITE = 'com.atproto.space.defs#repoWrite';

const IGNORED = 'ignored a notice for a group without a session or an active account';

let t: Awaited<ReturnType<typeof createTestServices>>;

let host: FakeGroupHost;

let groups: GroupSessions;

let notices: GroupNotices;

let logged: WrittenLine[];

beforeEach(async () => {
	t = await createTestServices();
	host = new FakeGroupHost();
	const { logger, lines } = writtenLog('info');
	logged = lines;
	({ groups, notices } = groupNotices(t, host, logger));
	await groups.connect({ group: GROUP, kind: 'performer', actor: await t.viewer(ROOT), scope: 'atproto' });
	await host.setMember(GROUP, ADA, ['member']);
	// Reading the members space through the group's session registers it for its host's notices.
	await groups.read(GROUP, MEMBERS_SPACE, MEMBERSHIP, ADA);
});

afterEach(async () => {
	await t.audit.idle();
	await t.db.destroy();
});

const members = () => host.space(GROUP, MEMBERS_SPACE);

/** Acts on the notice the host sends for `writer`'s last write, or on `update` in its place. */
async function notice(writer = GROUP, update?: GroupUpdate) {
	const [sent] = (await members()).notices(writer);

	await notices.handle(MEMBERS, update ?? sent?.update ?? { $type: WRITE });
}

const told = async () =>
	(await t.db.selectFrom('notification').select('recipientDid').execute()).map((row) => row.recipientDid);

const cursors = () => t.db.selectFrom('groupSpaceCursor').select(['repoDid']).execute();

describe('GroupNotices', () => {
	it('registers a space it reads with its token, and takes only that token for it', async () => {
		const [registration] = (await members()).registrations;
		const party = spaceUri(GROUP, SPACE_TYPE.party, 'self');

		expect(registration?.endpoint).toBe('https://localnetwork.test');
		expect(await notices.isRegistered(MEMBERS, registration?.token ?? '')).toBe(true);
		expect(await notices.isRegistered(party, registration?.token ?? '')).toBe(false);
		expect(await notices.isRegistered(MEMBERS, 'guessed')).toBe(false);
	});

	it('registers nothing without an endpoint to send notices to', async () => {
		const quiet = new GroupNotices({
			db: t.db,
			logger: silentLogger,
			identity: host.identity,
			groups,
			notify: t.notifications.notify.bind(t.notifications),
			endpoint: null
		});

		expect(await quiet.registration(MEMBERS)).toBeNull();
	});

	it('reads on from where the last notice left off, telling each new member once', async () => {
		await host.setMember(GROUP, BO, ['member']);
		await notice();
		expect(await told()).toEqual([BO]);

		// Two admissions, one notice: the second write's notice reads both from the cursor.
		await host.setMember(GROUP, 'did:plc:cy', ['member']);
		await host.setMember(GROUP, 'did:plc:di', ['member']);
		await notice();
		await notice();

		expect((await told()).toSorted()).toEqual([BO, 'did:plc:cy', 'did:plc:di']);
	});

	it('reads a long log a page per notice', async () => {
		await host.setMember(GROUP, BO, ['member']);
		await notice();
		(await members()).pageSize = 1;
		await host.setMember(GROUP, 'did:plc:cy', ['member']);
		await host.setMember(GROUP, 'did:plc:di', ['member']);

		await notice();
		expect(await told()).toEqual([BO, 'did:plc:cy']);

		await notice();
		expect(await told()).toEqual([BO, 'did:plc:cy', 'did:plc:di']);
	});

	it('keeps its cursor when the host lists a page of no ops that goes on', async () => {
		await host.setMember(GROUP, BO, ['member']);
		await notice();
		const before = await t.db.selectFrom('groupSpaceCursor').select('rev').executeTakeFirst();
		(await members()).overrides.set('com.atproto.space.listRepoOps', () =>
			Response.json({ ops: [], commit: { rev: 'zzzzzzzzzzzzz' }, cursor: 'more' })
		);

		await notice();

		expect(await t.db.selectFrom('groupSpaceCursor').select('rev').executeTakeFirst()).toEqual(before);
	});

	it('tells nobody about removals, roles, or a membership gone before it was read', async () => {
		await host.setMember(GROUP, BO, ['member']);
		await notice();
		const space = await members();
		const reads = () => space.requests.filter((request) => request.nsid === 'com.atproto.space.getRecord').length;
		const before = reads();
		await host.removeMember(GROUP, BO);
		await host.setRole(GROUP, 'door', { displayName: 'Door' });
		await host.setMember(GROUP, 'did:plc:cy', ['member']);
		await host.removeMember(GROUP, 'did:plc:cy');

		await notice();

		expect(await told()).toEqual([BO]);
		// Only Cy's membership is read, and it's gone: the removals have no record, and a role has no teller.
		expect(reads() - before).toBe(1);
	});

	it("leaves out what isn't an admission: another writer's, another space's, or one that isn't a membership", async () => {
		const performer = await host.space(GROUP, SPACE_TYPE.performer);
		await groups.read(GROUP, SPACE_TYPE.performer, MEMBERSHIP, BO);
		await performer.put(GROUP, MEMBERSHIP, BO, {
			$type: MEMBERSHIP,
			roles: ['member'],
			createdAt: '2026-12-15T00:00:00Z'
		});
		const [inPerformer] = performer.notices(GROUP);
		await notices.handle(spaceUri(GROUP, SPACE_TYPE.performer, 'self'), inPerformer?.update ?? { $type: WRITE });

		await (
			await members()
		).put(ADA, MEMBERSHIP, BO, { $type: MEMBERSHIP, roles: ['member'], createdAt: '2026-12-15T00:00:00Z' });
		await notice(ADA);

		await (await members()).put(GROUP, MEMBERSHIP, BO, { $type: MEMBERSHIP, roles: 'member' });
		await notice();

		expect(await told()).toEqual([]);
	});

	it('forgets a writer the space removed, and a space its host deleted', async () => {
		await host.setMember(GROUP, BO, ['member']);
		await notice();
		expect(await cursors()).toEqual([{ repoDid: GROUP }]);

		await notice(GROUP, { $type: 'com.atproto.space.defs#repoRemoved' });
		expect(await cursors()).toEqual([{ repoDid: GROUP }]);
		await notice(GROUP, { $type: 'com.atproto.space.defs#repoRemoved', repo: GROUP });
		expect(await cursors()).toEqual([]);

		const [registration] = (await members()).registrations;
		await notice(GROUP, { $type: 'com.atproto.space.notifySpaceUpdate#spaceDeleted' });
		expect(await notices.isRegistered(MEMBERS, registration?.token ?? '')).toBe(false);
	});

	it('registers again when its registration lapsed, with the same token', async () => {
		const space = await members();

		await notice(GROUP, { $type: 'com.atproto.space.notifySpaceUpdate#registrationExpired' });

		expect(space.registrations).toHaveLength(2);
		expect(new Set(space.registrations.map((registration) => registration.token)).size).toBe(1);
	});

	it('reads nothing for an update it has no use for', async () => {
		const space = await members();
		const asked = space.requests.length;

		await notice(GROUP, { $type: WRITE });
		await notice(GROUP, { $type: 'app.example.newKind', repo: GROUP });

		expect(space.requests.length).toBe(asked);
		expect(await cursors()).toEqual([]);
	});

	it('ignores a notice for a group whose session ended, or that never had one', async () => {
		await host.setMember(GROUP, BO, ['member']);
		expect(await groups.connectedKind(GROUP)).toBe('performer');
		await t.db.updateTable('groupSession').set({ endedAt: new Date().toISOString() }).execute();

		await notice();
		await notices.handle(spaceUri('did:plc:stranger', MEMBERS_SPACE, 'self'), { $type: WRITE, repo: GROUP });

		expect(await told()).toEqual([]);
		expect(logged.filter((line) => line.message === IGNORED)).toHaveLength(2);
	});

	it("ignores a notice for a group whose account isn't active, and hears it again once it is", async () => {
		await host.setMember(GROUP, BO, ['member']);
		t.accountStatus.set(GROUP, 'takendown');

		await notice();

		expect(await told()).toEqual([]);
		expect(logged.filter((line) => line.message === IGNORED)).toHaveLength(1);

		t.accountStatus.set(GROUP, 'active');
		await notice();

		expect(await told()).toEqual([BO]);
	});

	it("passes on a failure to list a writer's changes, and one a space URI that isn't one", async () => {
		(await members()).repoError = 'RepoTakendown';

		await expect(notice()).rejects.toThrow('RepoTakendown');
		await expect(notices.handle('at://did:plc:actgroup', { $type: WRITE })).rejects.toThrow('Not a space URI');
	});
});

describe('membership teller', () => {
	const admission: ToldRecord = {
		group: GROUP,
		kind: 'party',
		handle: 'warehouse.groups.test',
		spaceType: MEMBERS_SPACE,
		repo: GROUP,
		rkey: BO,
		uri: `${MEMBERS}/${GROUP}/${MEMBERSHIP}/${BO}`,
		cid: 'bafy',
		created: true,
		value: { $type: MEMBERSHIP, roles: ['member'], createdAt: '2026-12-15T00:00:00Z' }
	};

	it('names the group by its handle, or by its kind without one', () => {
		const result = membership.tell(admission);
		const joined = KINDS['group.joined'];

		expect(result?.to).toEqual([BO]);
		expect(joined.view(JSON.stringify(result?.data))).toEqual({ title: 'You joined @warehouse.groups.test' });
		expect(joined.view(JSON.stringify({ ...result?.data, handle: null }))).toEqual({ title: 'You joined a party' });
		expect(joined.lineOf(JSON.stringify(result?.data))?.did(1)).toBe('you joined');
	});
});
