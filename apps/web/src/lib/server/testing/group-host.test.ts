import type { JsonObject } from '@atproto/lex-json';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { SpaceCredentialManager } from '../atproto/credentials';
import { spaceUri } from '../atproto/spaces';
import { openDatabase } from '../db';
import { silentLogger } from '../logger';
import { SpaceSyncer } from '../sync/engine';
import { FakeGroupHost, MEMBERS_SPACE, MEMBERSHIP, ROLE } from './group-host';

const GROUPS = ['did:plc:actgroup', 'did:plc:partygroup'];

const MEMBERS = ['did:plc:ada', 'did:plc:bo', 'did:plc:cy', 'did:plc:dee'];

const ROLE_IDS = ['member', 'manager', 'owner'];

/** `group` is an index into GROUPS, which each run of the roster property names afresh. */
type RosterOp =
	| { op: 'setMember'; group: number; member: string; roles: string[] }
	| { op: 'removeMember'; group: number; member: string }
	| { op: 'setRole'; group: number; id: string; displayName: string }
	| { op: 'removeRole'; group: number; id: string };

const group = fc.constantFrom(...GROUPS.keys());

const member = fc.constantFrom(...MEMBERS);

const roleId = fc.constantFrom(...ROLE_IDS);

const rosterOp: fc.Arbitrary<RosterOp> = fc.oneof(
	fc.record({
		op: fc.constant('setMember' as const),
		group,
		member,
		roles: fc.uniqueArray(roleId, { minLength: 1, maxLength: 3 })
	}),
	fc.record({ op: fc.constant('removeMember' as const), group, member }),
	fc.record({ op: fc.constant('setRole' as const), group, id: roleId, displayName: fc.string({ maxLength: 12 }) }),
	fc.record({ op: fc.constant('removeRole' as const), group, id: roleId })
);

/** What a group's members space holds after `ops`, by `collection/rkey`. */
const expected = (ops: RosterOp[], of: number): Map<string, JsonObject> => {
	const records = new Map<string, JsonObject>();

	for (const step of ops.filter((candidate) => candidate.group === of)) {
		if (step.op === 'setMember') records.set(`${MEMBERSHIP}/${step.member}`, { roles: step.roles });

		if (step.op === 'removeMember') records.delete(`${MEMBERSHIP}/${step.member}`);

		if (step.op === 'setRole') records.set(`${ROLE}/${step.id}`, { displayName: step.displayName });

		if (step.op === 'removeRole') records.delete(`${ROLE}/${step.id}`);
	}

	return records;
};

const apply = async (host: FakeGroupHost, groups: string[], step: RosterOp): Promise<void> => {
	const did = groups[step.group];

	if (step.op === 'setMember') return host.setMember(did, step.member, step.roles, '2026-12-01T00:00:00.000Z');

	if (step.op === 'removeMember') return host.removeMember(did, step.member);

	if (step.op === 'setRole') return host.setRole(did, step.id, { displayName: step.displayName });

	return host.removeRole(did, step.id);
};

const membersSpaces = (groups: string[]) => groups.map((did) => spaceUri(did, MEMBERS_SPACE, 'self'));

type RosterReader = {
	read: Map<string, Map<string, JsonObject>>;
	watch: (groups: string[]) => Promise<void>;
	sync: (groups: string[]) => Promise<void>;
	close: () => Promise<void>;
};

/**
 * Reads groups' members spaces through the site's syncer, which checks every commit's MAC, into `read` by space and
 * `collection/rkey`. Its first sync of a space downloads it whole, and later ones read the oplog a page at a time.
 */
const rosterReader = async (host: FakeGroupHost): Promise<RosterReader> => {
	const db = await openDatabase(':memory:');
	const read = new Map<string, Map<string, JsonObject>>();

	const syncer = new SpaceSyncer({
		db,
		logger: silentLogger,
		notifyEndpoint: null,
		identity: host.identity,
		credentials: new SpaceCredentialManager({
			source: async () => ({ getDelegationToken: async () => 'token' }),
			identity: host.identity,
			logger: silentLogger
		}),
		onSpaceDropped: async () => {},
		onChange: async (change) => {
			const records = read.get(change.space) ?? new Map<string, JsonObject>();
			read.set(change.space, records);
			const key = `${change.collection}/${change.rkey}`;

			if (change.kind === 'delete') return void records.delete(key);
			const { $type: _type, createdAt: _createdAt, ...value } = change.value;
			records.set(key, value);
		}
	});

	return {
		read,
		watch: async (groups) => {
			for (const space of membersSpaces(groups)) await syncer.watch(space);
		},
		sync: async (groups) => {
			for (const space of membersSpaces(groups)) await syncer.sync(space);
		},
		close: () => db.destroy()
	};
};

/** Records synced whole, then removed and changed a page at a time, which few runs would reach by chance. */
const editedAfterSync: [RosterOp[], number, number] = [
	[
		{ op: 'setMember', group: 0, member: MEMBERS[0], roles: ['member'] },
		{ op: 'setRole', group: 0, id: 'member', displayName: 'Member' },
		{ op: 'setMember', group: 1, member: MEMBERS[1], roles: ['owner'] },
		{ op: 'removeMember', group: 0, member: MEMBERS[0] },
		{ op: 'removeRole', group: 0, id: 'member' },
		{ op: 'setMember', group: 1, member: MEMBERS[1], roles: ['manager', 'owner'] },
		{ op: 'setMember', group: 1, member: MEMBERS[2], roles: ['member'] }
	],
	3,
	1
];

describe('FakeGroupHost', () => {
	// Every request costs pure-JS P256 work (keys, credentials, request signatures, MACs), which a loaded machine
	// stretches past 10x, so runs are few and short, and they share one database and syncer, each with groups of its own.
	// Writing between two syncs makes the second one page through the oplog.
	it('serves each group exactly the roster written to it, at any page size', async () => {
		const host = new FakeGroupHost();
		const reader = await rosterReader(host);
		let runs = 0;

		try {
			await fc.assert(
				fc.asyncProperty(
					fc.array(rosterOp, { minLength: 4, maxLength: 8 }),
					fc.nat(),
					fc.integer({ min: 1, max: 3 }),
					async (ops, split, pageSize) => {
						const groups = GROUPS.map((did) => `${did}${runs}`);
						runs += 1;

						for (const did of groups) (await host.space(did, MEMBERS_SPACE)).pageSize = pageSize;
						await reader.watch(groups);
						const synced = split % (ops.length + 1);

						for (const step of ops.slice(0, synced)) await apply(host, groups, step);
						await reader.sync(groups);

						for (const step of ops.slice(synced)) await apply(host, groups, step);
						await reader.sync(groups);

						for (const [index, space] of membersSpaces(groups).entries()) {
							const got = reader.read.get(space) ?? new Map();
							expect(Object.fromEntries(got)).toEqual(Object.fromEntries(expected(ops, index)));
						}
					}
				),
				{ numRuns: 4, examples: [editedAfterSync] }
			);
		} finally {
			await reader.close();
		}
	});

	it('keeps one KEM key per group across its spaces', async () => {
		const host = new FakeGroupHost();
		const [did] = GROUPS;

		expect(host.kemKey(did)).toBeNull();
		await host.setMember(did, MEMBERS[0], ['member']);
		const key = host.kemKey(did);
		await (
			await host.space(did, 'computer.localnetwork.space.performer')
		).put(did, 'computer.localnetwork.test.note', 'a', {
			text: 'hi'
		});

		expect(key).toMatch(/^did:key:/);
		expect(host.kemKey(did)).toBe(key);
	});

	it('refuses a request for a space it does not host', async () => {
		const host = new FakeGroupHost();

		const asked = (space: string) =>
			host.fetch(`${host.url}/xrpc/com.atproto.space.listWriters?space=${encodeURIComponent(space)}`);

		const unknown = await asked(spaceUri(GROUPS[0], MEMBERS_SPACE, 'self'));
		const unnamed = await host.fetch(`${host.url}/xrpc/com.atproto.space.listWriters`);

		expect([unknown.status, await unknown.json()]).toEqual([400, { error: 'InvalidRequest' }]);
		expect([unnamed.status, await unnamed.json()]).toEqual([400, { error: 'InvalidRequest' }]);
	});
});
