import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_ACCESS } from '#lib/epk.ts';
import { COLLECTION } from '#lib/nsid.ts';
import type { JsonRecord } from '../atproto/repo-client';
import type { ProjectView } from '#lib/types.ts';
import { writtenAs, epkRequestSpace, spaceRecordUri } from '../atproto/spaces';
import { ForbiddenError } from '../core';
import { createTestServices, ROOT } from '../testing/core';
import type { BookingRecord } from './bookings';
import { FakeRootClient } from '../testing/fakes';
import { IndexedRepo } from '../happyview/indexed';
import { ManagerSpaces } from './manager-spaces';

const ADMIN = 'did:plc:admin';

const PROMOTER = 'did:plc:promoter';

const OLD = 'did:plc:old';

const NEW = 'did:plc:new';

describe('ManagerSpaces', () => {
	let t: Awaited<ReturnType<typeof createTestServices>>;
	let project: ProjectView;

	beforeEach(async () => {
		t = await createTestServices({ admins: [ADMIN], capable: [ADMIN, PROMOTER, OLD, NEW] });
		await t.turnOn(PROMOTER, 'promoter');

		project = await t.projectAdmin.create({
			actor: await t.viewer(ADMIN),
			profile: {
				name: 'Crew',
				kind: 'solo',
				genres: ['house'],
				location: { city: 'Berlin', country: 'DE', latE6: 52_520_000, lngE6: 13_405_000 }
			},
			managers: [OLD]
		});
	});
	afterEach(async () => {
		vi.restoreAllMocks();
		await t.audit.idle();
		await t.db.destroy();
	});

	/**
	 * Opens a booking thread with the project, for a show on `date` if given, and moves it to `status`: the promoter
	 * withdraws it, and the project's first manager answers it otherwise.
	 */
	const thread = async (status: string, date?: string) => {
		const promoter = await t.viewer(PROMOTER);

		const space = await t.bookings.start({
			actor: promoter,
			projectUri: project.uri,
			show: { title: status, ...(date && { date }) },
			message: 'Free?'
		});

		if (status !== 'open')
			await t.bookings.setStatus({
				actor: status === 'cancelled' ? promoter : await t.viewer(project.managers[0]),
				space,
				status
			});

		return space;
	};

	const members = (space: string) => [...(t.net.spaces.get(space)?.members.keys() ?? [])].sort();

	const setManagers = async (managers: string[]) => {
		project = await t.projectAdmin.setManagers({ actor: await t.viewer(ADMIN), project, managers });
	};

	const threadsOf = async (did: string) => (await t.bookings.threadsFor(did)).map((view) => view.space).sort();

	it("adds a new manager to the project's live booking threads, not its settled ones", async () => {
		const day = 24 * 60 * 60 * 1000;
		const open = await thread('open');
		const negotiating = await thread('negotiating');
		const upcoming = await thread('confirmed', new Date(Date.now() + day).toISOString());
		const undated = await thread('confirmed');
		const live = [open, negotiating, upcoming, undated];

		const settled = [
			await thread('confirmed', new Date(Date.now() - day).toISOString()),
			await thread('declined'),
			await thread('cancelled')
		];

		await setManagers([OLD, NEW]);

		for (const space of live) expect(members(space)).toEqual([NEW, OLD, PROMOTER].sort());

		for (const space of settled) expect(members(space)).toEqual([OLD, PROMOTER].sort());
		expect(await threadsOf(NEW)).toEqual(live.sort());
		const { thread: view } = await t.bookings.thread(await t.viewer(NEW), open);
		expect(view.participants.map((participant) => `${participant.role} ${participant.did}`).sort()).toEqual([
			`manager ${NEW}`,
			`manager ${OLD}`,
			`promoter ${PROMOTER}`
		]);
	});

	it('takes a removed manager out of every booking thread, in the space and in the app', async () => {
		await setManagers([OLD, NEW]);
		const open = await thread('open');
		const settled = await thread('declined');

		await setManagers([NEW]);

		for (const space of [open, settled]) expect(members(space)).toEqual([NEW, PROMOTER].sort());
		expect(await threadsOf(OLD)).toEqual([]);
		const old = await t.viewer(OLD);
		await expect(t.bookings.thread(old, open)).rejects.toBeInstanceOf(ForbiddenError);
		await expect(t.bookings.message({ actor: old, space: open, text: 'Still here?' })).rejects.toBeInstanceOf(
			ForbiddenError
		);

		// Their repo stays listed in the space, so a record synced from it now is ignored.
		await t.bookings.indexEvent({
			space: open,
			uri: spaceRecordUri(open, OLD, COLLECTION.bookingMessage, '3kaaaaaaaaaaa'),
			repoDid: OLD,
			collection: COLLECTION.bookingMessage,
			value: { text: 'Still here?', createdAt: new Date().toISOString() }
		});

		const { events } = await t.bookings.thread(await t.viewer(PROMOTER), open);
		expect(events.map((event) => event.text)).toEqual(['Free?']);
	});

	it("never adds or removes a booking's promoter, even when they manage the project", async () => {
		const open = await thread('open');

		await setManagers([OLD, PROMOTER]);
		expect(members(open)).toEqual([OLD, PROMOTER].sort());
		await setManagers([OLD]);
		expect(members(open)).toEqual([OLD, PROMOTER].sort());
		const { thread: view } = await t.bookings.thread(await t.viewer(PROMOTER), open);
		expect(view.participants.find((participant) => participant.did === PROMOTER)?.role).toBe('promoter');
	});

	it('changes nothing when the spaces already match the managers', async () => {
		const open = await thread('open');
		await setManagers([OLD, NEW]);
		// The audit log writes from the root too.
		await t.audit.idle();
		t.net.failWrites(ROOT, 1);

		await t.projects.reconcileManagerSpaces();
		await t.projects.reconcileManagerSpaces();

		// No member write was tried, so the failure is still waiting.
		expect(t.net.failures.get(ROOT)?.count).toBe(1);
		expect(members(open)).toEqual([NEW, OLD, PROMOTER].sort());
		expect(await threadsOf(NEW)).toEqual([open]);
	});

	it('finishes a sync that failed part way on the next reconcile', async () => {
		const open = await thread('open');
		await t.audit.idle();
		const ingest = t.net.onRecord;

		// The root's PDS fails both member writes right after it takes the new project record.
		t.net.onRecord = async (event) => {
			await ingest(event);
			t.net.onRecord = ingest;
			t.net.failWrites(ROOT, 2);
		};

		await setManagers([NEW]);

		expect(members(open)).toEqual([OLD, PROMOTER].sort());
		expect(await threadsOf(OLD)).toEqual([]);
		expect(await threadsOf(NEW)).toEqual([]);

		await t.projects.reconcileManagerSpaces();

		expect(members(open)).toEqual([NEW, PROMOTER].sort());
		expect(await threadsOf(NEW)).toEqual([open]);
	});

	it("fails closed on a space whose members it can't read, and finishes it on the next reconcile", async () => {
		const open = await thread('open');
		vi.spyOn(FakeRootClient.prototype, 'listMembers').mockRejectedValueOnce(new Error('space host is down'));

		await setManagers([NEW]);

		expect(await threadsOf(OLD)).toEqual([]);
		expect(await threadsOf(NEW)).toEqual([]);
		expect(members(open)).toEqual([OLD, PROMOTER].sort());

		await t.projects.reconcileManagerSpaces();
		expect(members(open)).toEqual([NEW, PROMOTER].sort());
		expect(await threadsOf(NEW)).toEqual([open]);
	});

	describe('a promoter who points their inquiry at another project', () => {
		let open: string;
		let other: ProjectView;

		beforeEach(async () => {
			open = await thread('open');

			other = await t.projectAdmin.create({
				actor: await t.viewer(ADMIN),
				profile: { ...project.profile, name: 'Other' },
				managers: [NEW]
			});

			const [key, inquiry] = t.net.spaceRecords
				.entries()
				.find(([stored]) => stored.startsWith(`${open}|${PROMOTER}|${COLLECTION.bookingInquiry}|`))!;

			t.net.spaceRecords.set(key, { ...inquiry, value: { ...inquiry.value, project: other.uri } });
		});

		/**
		 * Loses the local index of the thread and reads it back from the space, `first` repo's records first, with
		 * `opening` rewriting the root's.
		 */
		const rebuild = async (first: string, opening?: (value: JsonRecord) => JsonRecord) => {
			for (const table of ['bookingEvent', 'bookingParticipant', 'bookingThread'] as const)
				await t.db.deleteFrom(table).execute();

			for (const repo of [first, first === ROOT ? PROMOTER : ROOT]) {
				for (const record of t.net.spaceRecordsIn(open, repo)) {
					const collection = record.uri.split('/').at(-2)!;
					// SAFETY: the app wrote these records, each a booking record its lexicon checked.
					const value = (repo === ROOT && opening ? opening(record.value) : record.value) as BookingRecord;
					await t.bookings.indexEvent({ space: open, uri: record.uri, repoDid: repo, collection, value });
				}
			}
		};

		it.each([PROMOTER, ROOT])('keeps the project the root opened the thread with (%s indexed first)', async (first) => {
			await rebuild(first);

			const { thread: view } = await t.bookings.thread(await t.viewer(PROMOTER), open);
			expect(view.project?.uri).toBe(project.uri);
			await t.projects.reconcileManagerSpaces();
			expect(members(open)).toEqual([OLD, PROMOTER].sort());
			expect(await threadsOf(OLD)).toEqual([open]);
		});

		/** Drops the opening record's project, as a thread opened before it named one has none. */
		const legacy = ({ project: _project, ...value }: JsonRecord) => value;

		/** Loses the local audit log and reads back `repo`'s copies of it from the audit space. */
		const rebuildAudit = async (repo: string) => {
			await t.audit.idle();
			await t.db.deleteFrom('auditEntry').execute();

			for (const { uri, cid, value } of t.net.spaceRecordsIn(t.spaces.audit, repo))
				await t.audit.onSyncedCopy({ uri, repoDid: repo, rkey: uri.split('/').at(-1)!, cid, value });
		};

		it("vouches for a thread opened before the opening record named a project with the root's audit copy", async () => {
			await rebuild(PROMOTER, legacy);
			await rebuildAudit(ROOT);

			await setManagers([NEW]);
			expect(members(open)).toEqual([NEW, PROMOTER].sort());
			expect(await threadsOf(NEW)).toEqual([open]);
			expect(await threadsOf(OLD)).toEqual([]);
		});

		it("vouches for a thread whose audit entry names it in the alpha's form", async () => {
			await rebuild(PROMOTER, legacy);
			await t.audit.idle();
			await t.db
				.updateTable('auditEntry')
				.set({ subject: writtenAs(open)[1] })
				.where('subject', '=', open)
				.execute();

			await setManagers([NEW]);
			expect(members(open)).toEqual([NEW, PROMOTER].sort());
		});

		it("doesn't take a project from the promoter's own audit copy, even one with a chain", async () => {
			await rebuild(PROMOTER, legacy);
			await t.audit.idle();

			const [key, copy] = t.net.spaceRecords
				.entries()
				.find(
					([stored, { value }]) =>
						stored.startsWith(`${t.spaces.audit}|${PROMOTER}|`) && value.action === 'booking.create'
				)!;

			const forged = { ...copy.value, details: { project: other.uri }, chain: { seq: 1, prev: '', hash: 'forged' } };
			t.net.spaceRecords.set(key, { ...copy, value: forged });
			await rebuildAudit(PROMOTER);
			expect(await t.audit.list({ action: 'booking.create' })).toEqual([]);

			await t.projects.reconcileManagerSpaces();
			expect(members(open)).toEqual([OLD, PROMOTER].sort());
			expect(await threadsOf(NEW)).toEqual([]);
		});

		it('leaves a thread alone when its opening record and audit entry name different projects', async () => {
			await t.audit.idle();

			await t.db
				.updateTable('auditEntry')
				.set({ details: JSON.stringify({ project: other.uri }) })
				.where('action', '=', 'booking.create')
				.where('subject', '=', open)
				.execute();

			await setManagers([NEW]);
			expect(members(open)).toEqual([OLD, PROMOTER].sort());
			expect(await threadsOf(NEW)).toEqual([]);
		});
	});

	it("keeps a project's backstage, request and press kit spaces to its managers, leaving the people granted access", async () => {
		const old = await t.viewer(OLD);
		const draft = await t.epks.drafts.save(old, project, { values: { title: 'Clubs', access: DEFAULT_ACCESS } });
		const result = await t.epks.drafts.publish(old, project, draft!.rkey);

		if (result.kind !== 'published') throw new Error('the draft conflicts');
		const { epk } = result;
		await t.epks.invite(old, { epk, project }, PROMOTER);
		await t.epks.request(await t.viewer(ADMIN), { epk, project }, {});
		const backstage = t.epks.drafts.space(project);
		const requests = epkRequestSpace(ROOT, project.rkey);
		const access = (space: string) => Object.fromEntries(t.net.spaces.get(space)!.members);

		await setManagers([OLD, NEW]);
		expect(access(backstage)).toEqual({ [OLD]: { read: true, write: true }, [NEW]: { read: true, write: true } });
		// Nobody granted a press kit reads its requests.
		expect(access(requests)).toEqual({ [OLD]: { read: true, write: false }, [NEW]: { read: true, write: false } });
		expect(access(epk.space)).toEqual({
			[OLD]: { read: true, write: false },
			[NEW]: { read: true, write: false },
			[PROMOTER]: { read: true, write: false }
		});

		await setManagers([NEW]);
		expect(access(backstage)).toEqual({ [NEW]: { read: true, write: true } });
		expect(access(requests)).toEqual({ [NEW]: { read: true, write: false } });

		const left = {
			[NEW]: { read: true, write: false },
			[PROMOTER]: { read: true, write: false }
		};

		expect(access(epk.space)).toEqual(left);

		// A space whose grants or members can't be read is left for the next sync: the request space's grants count for
		// every press kit.
		const spy = vi.spyOn(FakeRootClient.prototype, 'listSpaceRecords').mockRejectedValueOnce(new Error('down'));
		await setManagers([OLD]);
		expect(access(epk.space)).toEqual(left);
		expect(access(backstage)).toEqual({ [OLD]: { read: true, write: true } });
		spy.mockRestore();

		vi.spyOn(FakeRootClient.prototype, 'listMembers').mockRejectedValue(new Error('down'));
		await setManagers([OLD]);
		expect(access(epk.space)).toEqual(left);
	});

	it("opens a thread with the managers in the root's repo while the directory is still behind", async () => {
		const { value } = t.net.records.get(`${ROOT}|${COLLECTION.project}|${project.rkey}`)!;
		const ingest = t.net.onRecord;
		// HappyView hasn't heard of the change yet.
		t.net.onRecord = async () => {};

		await t.net.client(ROOT).putRecord({
			collection: COLLECTION.project,
			rkey: project.rkey,
			record: { ...value, managers: [OLD, NEW] }
		});

		t.net.onRecord = ingest;
		expect((await t.projects.byUri(project.uri))?.managers).toEqual([OLD]);
		const open = await thread('open');
		expect(members(open)).toEqual([NEW, OLD, PROMOTER].sort());
		expect(await threadsOf(NEW)).toEqual([open]);
	});

	it("skips a grant record it can't read and still syncs the press kit's space", async () => {
		const old = await t.viewer(OLD);
		const draft = await t.epks.drafts.save(old, project, { values: { title: 'Clubs', access: DEFAULT_ACCESS } });
		const result = await t.epks.drafts.publish(old, project, draft!.rkey);

		if (result.kind !== 'published') throw new Error('the draft conflicts');
		const { epk } = result;
		await t.epks.request(await t.viewer(ADMIN), { epk, project }, {});
		await t.net.client(ROOT).putSpaceRecord({
			space: epkRequestSpace(ROOT, project.rkey),
			collection: COLLECTION.epkGrant,
			rkey: 'broken',
			record: { via: 'invited' }
		});

		await setManagers([NEW]);
		expect(members(epk.space)).toEqual([NEW]);
	});

	it('gives the threads the people who answer bookings, and the press kit spaces the people who manage them', async () => {
		const open = await thread('open');
		await t.epks.drafts.save(await t.viewer(OLD), project, { values: { title: 'Clubs', access: DEFAULT_ACCESS } });
		const backstage = t.epks.drafts.space(project);
		const spaces = new ManagerSpaces(t.core, new IndexedRepo(t.directory, t.core.logger, 0));
		const performer = { uri: project.uri, skey: project.rkey };

		await spaces.sync(performer, { pressKits: [OLD], bookings: [OLD, NEW] });
		expect(members(open)).toEqual([NEW, OLD, PROMOTER].sort());
		expect(members(backstage)).toEqual([OLD]);

		await spaces.sync(performer, { pressKits: [NEW], bookings: [OLD] });
		expect(members(open)).toEqual([OLD, PROMOTER].sort());
		expect(members(backstage)).toEqual([NEW]);
	});

	it('syncs nothing for a performer with no threads or press kit spaces', async () => {
		const spaces = new ManagerSpaces(t.core, new IndexedRepo(t.directory, t.core.logger, 0));
		const before = structuredClone([...t.net.spaces.values()].map((space) => [...space.members.keys()]));

		await spaces.sync(
			{ uri: `at://${ROOT}/${COLLECTION.listing}/3knothing`, skey: '3knothing' },
			{ pressKits: [NEW], bookings: [NEW] }
		);
		expect([...t.net.spaces.values()].map((space) => [...space.members.keys()])).toEqual(before);
	});
});
