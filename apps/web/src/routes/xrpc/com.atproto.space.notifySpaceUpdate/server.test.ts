import * as fc from 'fast-check';
import { sql } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { parseJson } from '#lib/server/db/index.ts';
import type { GroupNotices, GroupUpdate } from '#lib/server/groups/notices.ts';
import type { GroupSessions } from '#lib/server/groups/sessions.ts';
import type { Logger } from '#lib/server/logger.ts';
import { createTestServices, ROOT } from '#lib/server/testing/core.ts';
import { FakeGroupHost, MEMBERS_SPACE, MEMBERSHIP } from '#lib/server/testing/group-host.ts';
import { groupNotices } from '#lib/server/testing/group-notices.ts';
import { remoteObject } from '#lib/server/testing/remote-bodies.ts';
import { type WrittenLine, writtenLog } from '#lib/server/testing/written-log.ts';
import { callRoute } from '#lib/testing/route-event.ts';
import type { Flags } from '#lib/types.ts';
import { POST } from './+server.ts';

const SPACE = 'at:space/did:plc:authority/computer.localnetwork.space.booking/self';

const TOKEN = 'registered-token';

/** A syncer that registered SPACE with TOKEN, keeps which spaces it synced and how, and fails while `down`. */
class FakeSyncer {
	readonly runs: [string, string][] = [];
	down = false;

	async isRegistered(space: string, token: string) {
		return space === SPACE && token === TOKEN;
	}

	async sync(space: string) {
		this.run('sync', space);
	}

	async reauthorize(space: string) {
		this.run('reauthorize', space);
	}

	private run(how: string, space: string) {
		if (this.down) throw new Error('space host unreachable');
		this.runs.push([how, space]);
	}
}

let syncer: FakeSyncer;

/** What the endpoint logged, through `log`. */
let logged: WrittenLine[];

let log: Logger;

beforeEach(() => {
	syncer = new FakeSyncer();
	({ logger: log, lines: logged } = writtenLog('warn'));
});

/** Posts `body` to the endpoint, and returns its status and answer once the sync it started ran. */
async function notify(body: string) {
	const response = await callRoute(POST, {
		// No group space is registered, so a notice the syncer doesn't know is refused.
		app: { syncer, groupNotices: { isRegistered: async () => false } },
		request: new Request('https://localnetwork.test/xrpc/com.atproto.space.notifySpaceUpdate', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body
		}),
		log
	});

	await new Promise((resolve) => setImmediate(resolve));

	return { status: response.status, body: await response.json() };
}

const update = ($type: string, token = TOKEN) =>
	JSON.stringify({ space: SPACE, token, update: { $type, repo: 'did:plc:writer', spaceRev: '3mwcj3b6uak2f' } });

it.each(['com.atproto.space.defs#repoWrite', 'com.atproto.space.defs#repoRemoved', 'app.example.newKind'])(
	'syncs the space on a %s update',
	async ($type) => {
		expect(await notify(update($type))).toEqual({ status: 200, body: {} });
		expect(syncer.runs).toEqual([['sync', SPACE]]);
	}
);

it.each([
	'com.atproto.space.notifySpaceUpdate#spaceDeleted',
	'com.atproto.space.notifySpaceUpdate#registrationExpired'
])('syncs with a fresh credential on a %s notice, so the authority confirms it', async ($type) => {
	expect(await notify(update($type))).toEqual({ status: 200, body: {} });
	expect(syncer.runs).toEqual([['reauthorize', SPACE]]);
});

it('answers at once and logs the failure when the sync it started fails', async () => {
	syncer.down = true;

	expect(await notify(update('com.atproto.space.defs#repoWrite'))).toEqual({ status: 200, body: {} });
	expect(logged.map((line) => line.message)).toEqual(['notified sync failed']);
});

it('refuses an update without the token it registered the space with', async () => {
	expect(await notify(update('com.atproto.space.notifySpaceUpdate#spaceDeleted', 'guessed'))).toEqual({
		status: 401,
		body: { error: 'AuthenticationRequired' }
	});
	expect(syncer.runs).toEqual([]);
	expect(logged.map((line) => line.message)).toEqual(['rejected notifySpaceUpdate']);
});

it('refuses a body that is not JSON, or names no update', async () => {
	const invalid = { status: 400, body: { error: 'InvalidRequest' } };

	expect(await notify('not json')).toEqual(invalid);
	expect(await notify(JSON.stringify({ space: SPACE, token: TOKEN }))).toEqual(invalid);
	expect(syncer.runs).toEqual([]);
});

it('syncs only on an update carrying the token it registered the space with, and answers a 4xx to everything else', async () => {
	// Mostly the registered space and token, so an accepted update comes up in most runs.
	const space = fc.oneof(
		{ arbitrary: fc.constant(SPACE), weight: 3 },
		{ arbitrary: fc.constant(SPACE.replace('/self', '/other')), weight: 1 },
		{ arbitrary: fc.jsonValue(), weight: 1 }
	);

	const token = fc.oneof(
		{ arbitrary: fc.constant(TOKEN), weight: 3 },
		{ arbitrary: fc.constantFrom('guessed', TOKEN.slice(1), `${TOKEN}x`), weight: 1 },
		{ arbitrary: fc.jsonValue(), weight: 1 }
	);

	const updates = fc.oneof(
		fc.record({
			$type: fc.oneof(
				fc.constantFrom('com.atproto.space.defs#repoWrite', 'com.atproto.space.notifySpaceUpdate#spaceDeleted'),
				fc.jsonValue()
			)
		}),
		fc.jsonValue()
	);

	const fields = { space, token, update: updates };

	const body = fc.oneof(
		{ arbitrary: fc.record(fields).map((value) => JSON.stringify(value)), weight: 3 },
		{ arbitrary: remoteObject(fields), weight: 1 }
	);

	/** The only bodies the endpoint should act on: the registered space and token, and an update with a type. */
	const registered = z.object({
		space: z.literal(SPACE),
		token: z.literal(TOKEN),
		update: z.object({ $type: z.string() })
	});

	await fc.assert(
		fc.asyncProperty(body, async (sent) => {
			const before = syncer.runs.length;
			const { status } = await notify(sent);
			const accepted = registered.safeParse(parseJson<unknown>(sent, null)).success;

			expect(accepted ? [200] : [400, 401]).toContain(status);
			expect(syncer.runs.length - before).toBe(accepted ? 1 : 0);
		}),
		{ numRuns: 100 }
	);
});

describe('from a group host', () => {
	const GROUP = 'did:plc:actgroup';

	const OTHER = 'did:plc:othergroup';

	const BO = 'did:plc:bo';

	/** Something only Bo's membership holds, which nothing on the site may keep. */
	const SECRET_ROLE = 'unlisted-backstage-role';

	let t: Awaited<ReturnType<typeof createTestServices>>;

	let host: FakeGroupHost;

	let notices: GroupNotices;

	let groups: GroupSessions;

	/** What each group notice the endpoint took on came to. */
	let handled: Promise<void>[];

	beforeEach(async () => {
		t = await createTestServices();
		host = new FakeGroupHost();
		({ groups, notices } = groupNotices(t, host, log));
		handled = [];
		const staff = await t.viewer(ROOT);

		for (const group of [GROUP, OTHER]) {
			await groups.connect({ group, kind: 'performer', actor: { ...staff, isStaff: true }, scope: 'atproto' });
			await host.setMember(group, 'did:plc:ada', ['member']);
			// Reading the members space through the group's session registers it for its host's notices.
			await groups.read(group, MEMBERS_SPACE, MEMBERSHIP, 'did:plc:ada');
		}
	});

	afterEach(async () => {
		await t.audit.idle();
		await t.db.destroy();
	});

	/** A notice as a host sends it, with whatever token it holds. */
	type Sent = { space: string; token: string | undefined; update: GroupUpdate };

	/** Posts `body` as a group host would, and returns the answer once whatever it started has finished. */
	async function send(body: Sent, flags: Partial<Flags> = {}) {
		const response = await callRoute(POST, {
			app: {
				syncer,
				groupNotices: {
					isRegistered: (space: string, token: string) => notices.isRegistered(space, token),
					handle: (space: string, given: GroupUpdate) => {
						const handling = notices.handle(space, given);
						handled.push(handling);

						return handling;
					}
				}
			},
			flags,
			request: new Request('https://localnetwork.test/xrpc/com.atproto.space.notifySpaceUpdate', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify(body)
			}),
			log
		});

		await Promise.allSettled(handled);

		return { status: response.status, body: await response.json() };
	}

	const members = (group: string) => host.space(group, MEMBERS_SPACE);

	const inbox = () => t.db.selectFrom('notification').select(['recipientDid', 'kind', 'data', 'href']).execute();

	it('tells a member the host admitted that they joined, and keeps nothing of the membership', async () => {
		const createdAt = '2026-12-15T21:04:05.678Z';
		await host.setMember(GROUP, BO, ['member', SECRET_ROLE], createdAt);

		for (const notice of (await members(GROUP)).notices(GROUP)) {
			expect(await send(notice)).toEqual({ status: 200, body: {} });
		}

		const joined = { recipientDid: BO, kind: 'group.joined', href: '/dashboard' };
		const data = JSON.stringify({ group: GROUP, kind: 'performer', handle: null });
		expect(await inbox()).toEqual([{ ...joined, data }]);

		// A change of roles is the same membership written again, and tells nobody.
		await host.setMember(GROUP, BO, ['member']);

		for (const notice of (await members(GROUP)).notices(GROUP)) await send(notice);

		expect(await inbox()).toHaveLength(1);

		const tables = await sql<{ name: string }>`
			SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT GLOB 'sqlite_*'
		`.execute(t.db);

		for (const { name } of tables.rows) {
			const rows = JSON.stringify((await sql`SELECT * FROM ${sql.table(name)}`.execute(t.db)).rows);

			expect(rows, name).not.toContain(SECRET_ROLE);
			expect(rows, name).not.toContain(createdAt);
		}
	});

	it("refuses a notice that doesn't carry the token registered for that space, and reads nothing", async () => {
		await host.setMember(GROUP, BO, ['member']);
		const space = await members(GROUP);
		const [notice] = space.notices(GROUP);
		// Another group's host holds a token Local Network registered, but for that group's own space.
		const [elsewhere] = (await members(OTHER)).notices(OTHER);
		const asked = space.requests.length;
		const refused = { status: 401, body: { error: 'AuthenticationRequired' } };

		expect(await send({ ...notice, token: elsewhere?.token })).toEqual(refused);
		expect(await send({ ...notice, token: 'guessed' })).toEqual(refused);
		expect(space.requests.length).toBe(asked);
		expect(await inbox()).toEqual([]);
		expect(logged.map((line) => line.message)).toEqual(['rejected notifySpaceUpdate', 'rejected notifySpaceUpdate']);
	});

	it("tells nobody about a membership the website can't read, and says so", async () => {
		await host.setMember(GROUP, BO, ['member']);
		const space = await members(GROUP);
		// The host answers with records that don't check out against their MAC.
		space.forgeMacs = true;

		for (const notice of space.notices(GROUP)) expect(await send(notice)).toEqual({ status: 200, body: {} });

		expect(await inbox()).toEqual([]);
		expect(logged.map((line) => line.message)).toContain('could not read a group record a notice named');
	});

	it("answers at once and logs a notice whose writer the host won't list", async () => {
		await host.setMember(GROUP, BO, ['member']);
		const space = await members(GROUP);
		space.repoError = 'RepoTakendown';

		for (const notice of space.notices(GROUP)) expect(await send(notice)).toEqual({ status: 200, body: {} });

		expect(logged.map((line) => line.message)).toEqual(['notified group read failed']);
	});

	it('reads and tells nothing while pauseGroupNotifications is on', async () => {
		await host.setMember(GROUP, BO, ['member']);
		const space = await members(GROUP);
		const asked = space.requests.length;

		for (const notice of space.notices(GROUP)) {
			expect(await send(notice, { pauseGroupNotifications: true })).toEqual({ status: 200, body: {} });
		}

		expect(space.requests.length).toBe(asked);
		expect(await inbox()).toEqual([]);

		// Once it's off, the next notice reads on from where Local Network last read.
		for (const notice of space.notices(GROUP)) await send(notice);

		expect(await inbox()).toHaveLength(1);
	});
});
