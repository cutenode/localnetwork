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

const ROLE_IDS = ['member', 'manager', 'host', 'door', 'owner'];

type RosterOp =
	| { op: 'setMember'; group: string; member: string; roles: string[] }
	| { op: 'removeMember'; group: string; member: string }
	| { op: 'setRole'; group: string; id: string; displayName: string }
	| { op: 'removeRole'; group: string; id: string };

const group = fc.constantFrom(...GROUPS);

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
const expected = (ops: RosterOp[], of: string): Map<string, JsonObject> => {
	const records = new Map<string, JsonObject>();

	for (const step of ops.filter((candidate) => candidate.group === of)) {
		if (step.op === 'setMember') records.set(`${MEMBERSHIP}/${step.member}`, { roles: step.roles });

		if (step.op === 'removeMember') records.delete(`${MEMBERSHIP}/${step.member}`);

		if (step.op === 'setRole') records.set(`${ROLE}/${step.id}`, { displayName: step.displayName });

		if (step.op === 'removeRole') records.delete(`${ROLE}/${step.id}`);
	}

	return records;
};

const apply = async (host: FakeGroupHost, step: RosterOp): Promise<void> => {
	if (step.op === 'setMember') return host.setMember(step.group, step.member, step.roles, '2026-12-01T00:00:00.000Z');

	if (step.op === 'removeMember') return host.removeMember(step.group, step.member);

	if (step.op === 'setRole') return host.setRole(step.group, step.id, { displayName: step.displayName });

	return host.removeRole(step.group, step.id);
};

/** Reads each group's members space through the site's syncer, which checks every commit's MAC, by `collection/rkey`. */
const readRosters = async (host: FakeGroupHost): Promise<Map<string, Map<string, JsonObject>>> => {
	const db = await openDatabase(':memory:');
	const read = new Map<string, Map<string, JsonObject>>();

	try {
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

		for (const did of GROUPS) {
			const space = spaceUri(did, MEMBERS_SPACE, 'self');
			await syncer.watch(space);
			await syncer.sync(space);
		}
	} finally {
		await db.destroy();
	}

	return read;
};

describe('FakeGroupHost', () => {
	it('serves each group exactly the roster written to it, at any page size', async () => {
		await fc.assert(
			fc.asyncProperty(
				fc.array(rosterOp, { minLength: 1, maxLength: 12 }),
				fc.integer({ min: 1, max: 4 }),
				async (ops, pageSize) => {
					const host = new FakeGroupHost();

					for (const did of GROUPS) (await host.space(did, MEMBERS_SPACE)).pageSize = pageSize;

					for (const step of ops) await apply(host, step);
					const read = await readRosters(host);

					for (const did of GROUPS) {
						const got = read.get(spaceUri(did, MEMBERS_SPACE, 'self')) ?? new Map();
						expect(Object.fromEntries(got)).toEqual(Object.fromEntries(expected(ops, did)));
					}
				}
			),
			{ numRuns: 20 }
		);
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
