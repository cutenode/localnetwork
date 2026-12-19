import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { XRPCError } from '@atproto/api';
import { COLLECTION } from '#lib/nsid.ts';
import { rootSpaces, writtenAs } from '../atproto/spaces';
import { type Db, openDatabase } from '../db';
import { migrations } from '../db/migrations';
import { silentLogger } from '../logger';
import { FakeNetwork } from '../testing/fakes';
import { canonicalJson, chainHash, sanitizeDetails } from './chain';
import auditEntry from '../../../../../../lexicons/computer/localnetwork/audit/entry.json' with { type: 'json' };
import { AUDIT_ACTIONS, AuditLog, SUBJECT_KINDS } from './log';

const ROOT = 'did:plc:root';

const ALICE = 'did:plc:alice';

const BOB = 'did:plc:bob';

const space = rootSpaces(ROOT).audit;

describe('the audit entry lexicon', () => {
	const { properties } = auditEntry.defs.main.record;

	it('lists every action and subject kind the log records, so other readers know them', () => {
		expect(properties.action.knownValues).toEqual([...AUDIT_ACTIONS]);
		expect(properties.subjectKind.knownValues).toEqual([...SUBJECT_KINDS]);
	});
});

describe('AuditLog', () => {
	let db: Db;
	let net: FakeNetwork;
	let log: AuditLog;
	let capable: Set<string>;
	let sessions: Set<string>;

	beforeEach(async () => {
		db = await openDatabase(':memory:');
		net = new FakeNetwork();
		capable = new Set([ALICE]);
		sessions = new Set([ALICE]);
		log = new AuditLog({
			db,
			logger: silentLogger,
			auditSpace: () => space,
			rootDid: () => ROOT,
			rootClient: async () => net.client(ROOT),
			userClient: async (did) => (sessions.has(did) ? net.client(did) : null),
			spacesCapable: async (did) => capable.has(did),
			maxAttempts: 3
		});
	});
	afterEach(() => db.destroy());

	it('writes the actor copy and a chained root copy with the same record key', async () => {
		const entry = await log.record(
			{
				actor: ALICE,
				action: 'auth.login',
				subject: ALICE,
				subjectKind: 'account',
				summary: 'Signed in',
				details: { ratio: 0.5 }
			},
			{ awaitDelivery: true }
		);

		const stored = await log.get(entry.id);
		expect(stored?.rootStatus).toBe('written');
		expect(stored?.actorStatus).toBe('written');
		expect(stored?.nextAttemptAt).toBeNull();

		const rootCopy = await net
			.client(ROOT)
			.getSpaceRecord({ space, repo: ROOT, collection: COLLECTION.auditEntry, rkey: entry.id });

		const aliceCopy = await net
			.client(ROOT)
			.getSpaceRecord({ space, repo: ALICE, collection: COLLECTION.auditEntry, rkey: entry.id });

		expect(rootCopy?.value.chain).toEqual({ seq: 1, prev: '', hash: entry.hash });
		expect(aliceCopy?.value.chain).toBeUndefined();
		expect(aliceCopy?.value).toMatchObject({
			actor: ALICE,
			action: 'auth.login',
			summary: 'Signed in',
			details: { ratio: '0.5' }
		});
		expect(rootCopy?.value.$type).toBe(COLLECTION.auditEntry);
	});

	it('chains entries and verifies the chain', async () => {
		for (let i = 0; i < 5; i++) {
			await log.record({ actor: ALICE, action: 'planner.save', summary: `save ${i}` }, { awaitDelivery: true });
		}

		const entries = await log.list();
		expect(entries.map((e) => e.seq)).toEqual([5, 4, 3, 2, 1]);
		expect(entries[0].prevHash).toBe(entries[1].hash);
		expect(await log.verifyChain()).toEqual({ ok: true, checked: 5 });

		await db.updateTable('auditEntry').set({ summary: 'tampered' }).where('seq', '=', 3).execute();
		expect(await log.verifyChain()).toMatchObject({ ok: false, brokenAt: 3, problem: 'content changed' });
	});

	it('detects deleted entries', async () => {
		for (let i = 0; i < 3; i++) await log.record({ actor: ALICE, action: 'planner.save', summary: `s${i}` });
		await db.deleteFrom('auditEntry').where('seq', '=', 2).execute();
		expect(await log.verifyChain()).toMatchObject({ ok: false, brokenAt: 2, problem: 'missing entry' });
	});

	it('serializes concurrent appends into a gapless chain', async () => {
		await Promise.all(
			Array.from({ length: 20 }, (_, i) => log.record({ actor: ROOT, action: 'system.space', summary: `n${i}` }))
		);
		expect((await log.verifyChain()).checked).toBe(20);
	});

	it('marks root-actor copies as self and non-spaces accounts as unsupported', async () => {
		const own = await log.record({ actor: ROOT, action: 'system.bootstrap', summary: 'boot' }, { awaitDelivery: true });
		expect((await log.get(own.id))?.actorStatus).toBe('self');
		const legacy = await log.record({ actor: BOB, action: 'auth.login', summary: 'hi' }, { awaitDelivery: true });
		const stored = await log.get(legacy.id);
		expect(stored?.actorStatus).toBe('unsupported');
		expect(stored?.rootStatus).toBe('written');
	});

	it('retries failed copies with backoff and gives up after max attempts', async () => {
		capable.add(BOB);
		net.failWrites(ROOT, 1);

		const entry = await log.record(
			{ actor: BOB, action: 'auth.login', summary: 'no session' },
			{ awaitDelivery: true }
		);

		let stored = await log.get(entry.id);
		expect(stored?.rootStatus).toBe('pending');
		expect(stored?.rootAttempts).toBe(1);
		expect(stored?.actorStatus).toBe('pending');
		expect(stored?.actorError).toMatch(/No active session/);
		expect(stored?.nextAttemptAt).not.toBeNull();

		await db
			.updateTable('auditEntry')
			.set({ nextAttemptAt: new Date(0).toISOString() })
			.execute();
		expect(await log.processPending()).toBe(1);
		stored = await log.get(entry.id);
		expect(stored?.rootStatus).toBe('written');

		for (let i = 0; i < 3; i++) {
			await db
				.updateTable('auditEntry')
				.set({ nextAttemptAt: new Date(0).toISOString() })
				.execute();
			await log.processPending();
		}

		stored = await log.get(entry.id);
		expect(stored?.actorStatus).toBe('failed');
		expect(stored?.nextAttemptAt).toBeNull();
		expect(await log.stats()).toMatchObject({ total: 1, failed: 1, pending: 0 });
	});

	it('sends a copy the host refused for an alpha space ref once migration 036 puts it back, keeping the chain', async () => {
		const alphaSpace = writtenAs(space)[1];
		const refused = new XRPCError(400, 'InvalidRequest', `Invalid space-ref (got "${alphaSpace}") at $.space`);
		net.failWrites(ROOT, 3, refused);

		const entry = await log.record({ actor: ROOT, action: 'system.space', summary: 'x' }, { awaitDelivery: true });

		for (let i = 0; i < 2; i++) {
			await db
				.updateTable('auditEntry')
				.set({ nextAttemptAt: new Date(0).toISOString() })
				.execute();
			await log.processPending();
		}

		expect(await log.get(entry.id)).toMatchObject({ rootStatus: 'failed', rootAttempts: 3, nextAttemptAt: null });
		expect(await log.processPending()).toBe(0);

		await migrations['036_audit_space_ref_retry'].up(db);

		expect(await log.processPending()).toBe(1);
		expect(await log.get(entry.id)).toMatchObject({ rootStatus: 'written', rootError: null, nextAttemptAt: null });
		expect(await log.verifyChain()).toEqual({ ok: true, checked: 1 });
	});

	it('treats an already-written copy as success (idempotent redelivery)', async () => {
		const entry = await log.record({ actor: ALICE, action: 'auth.login', summary: 'x' }, { awaitDelivery: true });
		await db
			.updateTable('auditEntry')
			.set({ rootStatus: 'pending', actorStatus: 'pending' })
			.where('id', '=', entry.id)
			.execute();
		await log.deliver(entry.id);
		const stored = await log.get(entry.id);
		expect(stored?.rootStatus).toBe('written');
		expect(stored?.actorStatus).toBe('written');
	});

	it('verifies copies found by sync and rebuilds lost entries from the root chain', async () => {
		const entry = await log.record(
			{ actor: ALICE, action: 'request.submit', summary: 'filed', changes: [{ field: 'name', after: 'X' }] },
			{ awaitDelivery: true }
		);

		for (const repo of [ROOT, ALICE]) {
			const copy = await net
				.client(ROOT)
				.getSpaceRecord({ space, repo, collection: COLLECTION.auditEntry, rkey: entry.id });

			await log.onSyncedCopy({ uri: copy!.uri, repoDid: repo, rkey: entry.id, cid: copy!.cid, value: copy!.value });
		}

		const stored = await log.get(entry.id);
		expect(stored?.rootStatus).toBe('verified');
		expect(stored?.actorStatus).toBe('verified');

		await db.deleteFrom('auditEntry').execute();

		const copy = await net
			.client(ROOT)
			.getSpaceRecord({ space, repo: ROOT, collection: COLLECTION.auditEntry, rkey: entry.id });

		await log.onSyncedCopy({ uri: copy!.uri, repoDid: ROOT, rkey: entry.id, cid: copy!.cid, value: copy!.value });
		expect(await log.verifyChain()).toEqual({ ok: true, checked: 1 });
	});

	it("finds a space's entries from before its URI moved, by the space or by a search for it", async () => {
		const [now, alpha] = writtenAs(space);
		await log.record({ actor: ALICE, action: 'flag.update', summary: 'before', subject: alpha });
		await log.record({ actor: ALICE, action: 'flag.update', summary: 'after', subject: now });

		const summaries = async (filter: { subject: string } | { query: string }) =>
			new Set((await log.list(filter)).map((entry) => entry.summary));

		expect(await summaries({ subject: now })).toEqual(new Set(['before', 'after']));
		expect(await summaries({ query: now })).toEqual(new Set(['before', 'after']));
	});

	it('filters by an action, or by its group without taking in a group that starts the same', async () => {
		await log.record({ actor: ALICE, action: 'flag.update', summary: 'on' });
		await log.record({ actor: ALICE, action: 'flagGroup.create', summary: 'group' });

		expect((await log.list({ action: 'flag' })).map((entry) => entry.action)).toEqual(['flag.update']);
		expect((await log.list({ action: 'flag.update' })).map((entry) => entry.action)).toEqual(['flag.update']);
		expect((await log.list({ action: 'flagGroup' })).map((entry) => entry.action)).toEqual(['flagGroup.create']);
	});

	it('reports orphan copies that have no root entry', async () => {
		await log.onSyncedCopy({ uri: 'at://x', repoDid: BOB, rkey: 'zzz', cid: 'c', value: { actor: BOB } });
		expect((await log.orphans()).map((o) => o.repoDid)).toEqual([BOB]);
	});

	it('filters the log', async () => {
		await log.record({ actor: ALICE, action: 'auth.login', summary: 'Alice in' });
		await log.record({
			actor: BOB,
			action: 'request.submit',
			summary: 'Bob filed a claim',
			subject: 'at://p',
			outcome: 'denied'
		});
		expect((await log.list({ actor: BOB })).length).toBe(1);
		expect((await log.list({ action: 'auth' })).length).toBe(1);
		expect((await log.list({ query: 'claim' })).length).toBe(1);
		expect((await log.list({ outcome: 'denied' })).length).toBe(1);
		expect((await log.list({ subject: 'at://p' })).length).toBe(1);
		expect((await log.list({ before: 2 })).length).toBe(1);
	});

	it('keeps appending after an entry fails to append', async () => {
		const failing = new AuditLog({
			db,
			logger: silentLogger,
			auditSpace: () => space,
			rootDid: () => ROOT,
			rootClient: async () => net.client(ROOT),
			userClient: async () => null,
			spacesCapable: async (did) => {
				if (did === BOB) throw new Error('scopes unreadable');

				return true;
			},
			maxAttempts: 3
		});

		await expect(failing.record({ actor: BOB, action: 'auth.login', summary: 'lost' })).rejects.toThrow(
			'scopes unreadable'
		);
		const kept = await failing.record({ actor: ROOT, action: 'system.space', summary: 'kept' });
		await failing.idle();

		expect(kept.seq).toBe(1);
		expect(await failing.verifyChain()).toEqual({ ok: true, checked: 1 });
	});

	it('waits for deliveries it started to finish', async () => {
		const entry = await log.record({ actor: ALICE, action: 'auth.login', summary: 'in' });
		await log.idle();

		expect((await log.get(entry.id))?.rootStatus).toBe('written');
	});

	it('copies an entry role, reason and details to atproto', async () => {
		const entry = await log.record(
			{
				actor: ROOT,
				actorRole: 'admin',
				action: 'record.delete',
				summary: 'Removed',
				reason: 'spam',
				details: { count: 2 }
			},
			{ awaitDelivery: true }
		);

		const copy = await net
			.client(ROOT)
			.getSpaceRecord({ space, repo: ROOT, collection: COLLECTION.auditEntry, rkey: entry.id });

		expect(copy?.value).toMatchObject({ actorRole: 'admin', reason: 'spam', details: { count: 2 } });
	});

	it('does nothing when asked to deliver an entry it does not have', async () => {
		await expect(log.deliver('missing')).resolves.toBeUndefined();
		expect(await log.list()).toEqual([]);
	});

	it('delivers an entry once when asked twice at the same time', async () => {
		const entry = await log.record({ actor: ROOT, action: 'system.space', summary: 'once' }, { awaitDelivery: true });
		await db.updateTable('auditEntry').set({ rootStatus: 'pending' }).where('id', '=', entry.id).execute();
		net.failWrites(ROOT, 1);

		await Promise.all([log.deliver(entry.id), log.deliver(entry.id)]);

		expect(await log.get(entry.id)).toMatchObject({ rootStatus: 'pending', rootAttempts: 1 });
	});

	it('gives up on the root copy after max attempts', async () => {
		net.failWrites(ROOT, 3);
		const entry = await log.record({ actor: ROOT, action: 'system.space', summary: 'down' }, { awaitDelivery: true });

		for (let i = 0; i < 2; i++) await log.deliver(entry.id);

		expect(await log.get(entry.id)).toMatchObject({ rootStatus: 'failed', rootAttempts: 3, nextAttemptAt: null });
	});

	it('keeps the error text of a failure that is not an Error, clipped to 500 characters', async () => {
		const throwing = (thrown: string | Error) =>
			new AuditLog({
				db,
				logger: silentLogger,
				auditSpace: () => space,
				rootDid: () => ROOT,
				rootClient: async () => {
					throw thrown;
				},
				userClient: async () => null,
				spacesCapable: async () => true,
				maxAttempts: 3
			});

		const plain = await throwing('PDS unreachable').record(
			{ actor: ROOT, action: 'system.space', summary: 'a' },
			{ awaitDelivery: true }
		);

		const long = await throwing(new Error('x'.repeat(600))).record(
			{ actor: ROOT, action: 'system.space', summary: 'b' },
			{ awaitDelivery: true }
		);

		expect((await log.get(plain.id))?.rootError).toBe('PDS unreachable');
		expect((await log.get(long.id))?.rootError).toBe(`${'x'.repeat(499)}…`);
	});

	it('fails a copy the PDS says exists but cannot find', async () => {
		net.failWrites(ROOT, 1, new XRPCError(400, 'RecordAlreadyExists', 'already there'));
		const entry = await log.record({ actor: ROOT, action: 'system.space', summary: 'ghost' }, { awaitDelivery: true });

		expect(await log.get(entry.id)).toMatchObject({ rootStatus: 'pending', rootError: 'already there' });
	});

	it('never downgrades a copy that sync verified while it was being written', async () => {
		const verifying = new AuditLog({
			db,
			logger: silentLogger,
			auditSpace: () => space,
			rootDid: () => ROOT,
			rootClient: async () => {
				await db.updateTable('auditEntry').set({ rootStatus: 'verified' }).execute();

				return net.client(ROOT);
			},
			userClient: async (did) => {
				await db.updateTable('auditEntry').set({ actorStatus: 'verified' }).execute();

				return net.client(did);
			},
			spacesCapable: async () => true,
			maxAttempts: 3
		});

		const entry = await verifying.record(
			{ actor: ALICE, action: 'auth.login', summary: 'raced' },
			{ awaitDelivery: true }
		);

		expect(await log.get(entry.id)).toMatchObject({ rootStatus: 'verified', actorStatus: 'verified' });
	});

	it('counts nothing in an empty log', async () => {
		expect(await log.stats()).toEqual({ total: 0, pending: 0, failed: 0, unsupported: 0 });
	});

	it('detects an entry whose link to the one before was changed', async () => {
		for (let i = 0; i < 2; i++) await log.record({ actor: ROOT, action: 'system.space', summary: `l${i}` });
		await db
			.updateTable('auditEntry')
			.set({ prevHash: 'f'.repeat(64) })
			.where('seq', '=', 2)
			.execute();

		expect(await log.verifyChain()).toMatchObject({ ok: false, brokenAt: 2, problem: 'broken link' });
	});

	describe('copies found by sync', () => {
		const copyOf = async (repo: string, rkey: string) =>
			(await net.client(ROOT).getSpaceRecord({ space, repo, collection: COLLECTION.auditEntry, rkey }))!;

		it('ignores a copy of an entry from someone other than the root or the actor', async () => {
			const entry = await log.record({ actor: ALICE, action: 'auth.login', summary: 'in' }, { awaitDelivery: true });
			const copy = await copyOf(ALICE, entry.id);

			await log.onSyncedCopy({ uri: 'at://bob', repoDid: BOB, rkey: entry.id, cid: copy.cid, value: copy.value });

			expect(await log.get(entry.id)).toMatchObject({ rootStatus: 'written', actorStatus: 'written' });
		});

		it('flags a root or actor copy edited after the fact', async () => {
			const entry = await log.record({ actor: ALICE, action: 'auth.login', summary: 'in' }, { awaitDelivery: true });

			for (const repo of [ROOT, ALICE]) {
				const copy = await copyOf(repo, entry.id);
				const value = { ...copy.value, summary: 'edited' };
				await log.onSyncedCopy({ uri: copy.uri, repoDid: repo, rkey: entry.id, cid: copy.cid, value });
			}

			expect(await log.get(entry.id)).toMatchObject({
				rootStatus: 'failed',
				rootError: 'Root copy in the repo does not match this entry',
				actorStatus: 'failed',
				actorError: "Actor's copy in their repo does not match this entry"
			});
		});

		it('leaves a verified copy as it was when sync sees it again', async () => {
			const entry = await log.record({ actor: ROOT, action: 'system.space', summary: 'x' }, { awaitDelivery: true });
			const copy = await copyOf(ROOT, entry.id);
			const synced = { uri: copy.uri, repoDid: ROOT, rkey: entry.id, cid: copy.cid, value: copy.value };
			await log.onSyncedCopy(synced);
			await log.onSyncedCopy({ ...synced, uri: 'at://elsewhere' });

			expect(await log.get(entry.id)).toMatchObject({ rootStatus: 'verified', rootUri: copy.uri });
		});

		it('skips a root copy with no chain when rebuilding', async () => {
			await log.onSyncedCopy({ uri: 'at://r', repoDid: ROOT, rkey: 'lost', cid: 'c', value: { actor: ALICE } });

			expect(await log.get('lost')).toBeUndefined();
		});

		it('rebuilds an entry from a root copy that only has its chain', async () => {
			const chain = { seq: 1, prev: '', hash: 'h' };
			await log.onSyncedCopy({ uri: 'at://r', repoDid: ROOT, rkey: 'bare', cid: 'c', value: { chain } });

			expect(await log.get('bare')).toMatchObject({
				actorDid: '',
				action: '',
				summary: '',
				changes: null,
				details: null,
				outcome: 'success',
				via: 'web',
				actorStatus: 'pending',
				rootStatus: 'verified'
			});
			expect((await log.get('bare'))?.createdAt).toMatch(/^\d{4}-/);
		});

		it('rebuilds the root own entry as needing no actor copy', async () => {
			const chain = { seq: 1, prev: '', hash: 'h' };
			const value = { chain, actor: ROOT, details: { n: 1 } };
			await log.onSyncedCopy({ uri: 'at://r', repoDid: ROOT, rkey: 'own', cid: 'c', value });

			expect(await log.get('own')).toMatchObject({ actorStatus: 'self', details: '{"n":1}' });
		});
	});
});

describe('chain helpers', () => {
	it('produces canonical JSON regardless of key order', () => {
		expect(canonicalJson({ b: 1, a: { d: 2, c: [3, { f: 1, e: 0 }] }, z: undefined })).toBe(
			'{"a":{"c":[3,{"e":0,"f":1}],"d":2},"b":1}'
		);
	});

	it('hashes deterministically and ignores null fields', () => {
		const base = {
			id: '1',
			seq: 1,
			actor: 'a',
			action: 'x',
			summary: 's',
			outcome: 'success',
			via: 'web',
			createdAt: 't'
		};

		expect(chainHash({ ...base, reason: null }, '')).toBe(chainHash(base, ''));
		expect(chainHash(base, 'p')).not.toBe(chainHash(base, ''));
	});

	it('keeps the hash of an existing entry byte-for-byte stable', () => {
		const content = {
			id: '3l4abcxyz2k2a',
			seq: 7,
			actor: 'did:plc:alice',
			actorRole: null,
			action: 'request.submit',
			subject: 'at://did:plc:alice/computer.localnetwork.moderation.request/3l4',
			subjectKind: 'request',
			summary: 'Filed a claim for “Neon Tide”',
			changes: [
				{ field: 'name', after: 'Neon Tide' },
				{ field: 'genres', before: 'house', after: 'house, techno' }
			],
			details: { ratio: '0.5', admins: ['did:plc:a', 'did:plc:b'], nested: { z: 1, a: null, m: [true, null] } },
			outcome: 'success',
			reason: null,
			via: 'web',
			createdAt: '2026-01-02T03:04:05.678Z'
		};

		expect(chainHash(content, 'f'.repeat(64))).toBe('45ad25f300c5ada1eb27321d629360666b9e314e6343fc535c92584a31a095f5');
		expect(chainHash({ ...content, changes: undefined, details: undefined }, '')).toBe(
			'2c1b5249dbe613aa6e48390f375e15b36da67e96c57228b6741060e457a95b04'
		);
	});

	it('sanitizes details for the atproto data model', () => {
		expect(
			sanitizeDetails({
				f: 1.5,
				i: 2,
				b: true,
				n: null,
				u: undefined,
				d: new Date(0),
				big: 10n,
				s: 'x'.repeat(5000),
				arr: [1, undefined]
			})
		).toMatchObject({ f: '1.5', i: 2, b: true, d: '1970-01-01T00:00:00.000Z', big: '10', arr: [1, null] });
		expect(sanitizeDetails({ a: { b: { c: { d: { e: { f: { g: 1 } } } } } } })).toEqual({
			a: { b: { c: { d: { e: { f: '[truncated]' } } } } }
		});
		expect(sanitizeDetails({ a: { b: { c: { d: { e: { f: [1] } } } } } })).toEqual({
			a: { b: { c: { d: { e: { f: '[truncated]' } } } } }
		});
	});
});
