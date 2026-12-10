import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_ACCESS } from '#lib/epk.ts';
import { COLLECTION, SPACE_TYPE } from '#lib/nsid.ts';
import type { ProjectView } from '#lib/types.ts';
import type { JsonRecord } from '../atproto/repo-client';
import { memberSpacePolicy } from '../atproto/repo-client';
import { backstageSpace, epkRequestSpace, spaceRecordUri } from '../atproto/spaces';
import { ForbiddenError } from '../core';
import { createTestServices, ROOT } from '../testing/core';
import { listedDj } from '../testing/performers';
import type { BookingRecord } from './bookings';
import { FakeRootClient } from '../testing/fakes';
import { IndexedRepo } from '../happyview/indexed';
import { ManagerSpaces } from './manager-spaces';

const ADMIN = 'did:plc:admin';

const PROMOTER = 'did:plc:promoter';

const OLD = 'did:plc:old';

const NEW = 'did:plc:new';

/** Someone the DJ's people can't see being part of their threads: someone in their space who hid. */
const QUIET = 'did:plc:quiet';

/** OLD, a listed DJ, and their own space. */
type ListedDjSpace = { uri: string; space: string; skey: string };

describe('ManagerSpaces', () => {
	let t: Awaited<ReturnType<typeof createTestServices>>;
	let dj: ListedDjSpace;

	beforeEach(async () => {
		t = await createTestServices({ admins: [ADMIN], capable: [ADMIN, PROMOTER, OLD, NEW, QUIET] });
		await t.turnOn(PROMOTER, 'promoter');
		const uri = await listedDj(t, ADMIN, OLD, { name: 'Crew' });
		const space = await t.sharedSpaces.createDj(await t.viewer(OLD), OLD);
		dj = { uri, space, skey: space.split('/').at(-1)! };
	});
	afterEach(async () => {
		vi.restoreAllMocks();
		await t.audit.idle();
		await t.db.destroy();
	});

	/**
	 * Opens a booking thread with the DJ, for a show on `date` if given, and moves it to `status`: the promoter
	 * withdraws it, and OLD answers it otherwise.
	 */
	const thread = async (status: string, date?: string) => {
		const promoter = await t.viewer(PROMOTER);

		const space = await t.bookings.start({
			actor: promoter,
			performerUri: dj.uri,
			show: { title: status, ...(date && { date }) },
			message: 'Free?'
		});

		if (status !== 'open')
			await t.bookings.setStatus({
				actor: status === 'cancelled' ? promoter : await t.viewer(OLD),
				space,
				status
			});

		return space;
	};

	const members = (space: string) => [...(t.net.spaces.get(space)?.members.keys() ?? [])].sort();

	const admin = () => t.viewer(ADMIN);

	/** Adds `did` to the DJ's space, turning on their performer sections first for a member, which only a DJ can be. */
	const add = async (did: string, role: 'member' | 'manager' = 'member') => {
		if (role === 'member') await t.turnOn(did, 'performer');

		return t.sharedSpaces.addPerson(await admin(), dj.space, { did, role });
	};

	const remove = async (did: string) => t.sharedSpaces.removePerson(await admin(), dj.space, did);

	const threadsOf = async (did: string) => (await t.bookings.threadsFor(did)).map((view) => view.space).sort();

	const roles = async (space: string) =>
		(await t.bookings.thread(await t.viewer(PROMOTER), space)).thread.participants
			.map((participant) => `${participant.role} ${participant.did}`)
			.sort();

	it("adds someone who starts answering the DJ's bookings to their live threads, not their settled ones", async () => {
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

		await add(NEW);

		for (const space of live) expect(members(space)).toEqual([NEW, OLD, PROMOTER].sort());

		for (const space of settled) expect(members(space)).toEqual([OLD, PROMOTER].sort());
		expect(await threadsOf(NEW)).toEqual(live.sort());
		expect(await roles(open)).toEqual([`manager ${NEW}`, `performer ${OLD}`, `promoter ${PROMOTER}`]);
	});

	it("takes someone out of every thread once they leave the DJ's space, in the space and in the app", async () => {
		await add(NEW);
		const open = await thread('open');
		const settled = await thread('declined');

		await remove(NEW);

		for (const space of [open, settled]) expect(members(space)).toEqual([OLD, PROMOTER].sort());
		expect(await threadsOf(NEW)).toEqual([]);
		const gone = await t.viewer(NEW);
		await expect(t.bookings.thread(gone, open)).rejects.toBeInstanceOf(ForbiddenError);
		await expect(t.bookings.message({ actor: gone, space: open, text: 'Still here?' })).rejects.toBeInstanceOf(
			ForbiddenError
		);

		// Their repo stays listed in the space, so a record synced from it now is ignored.
		await t.bookings.indexEvent({
			space: open,
			uri: spaceRecordUri(open, NEW, COLLECTION.bookingMessage, '3kaaaaaaaaaaa'),
			repoDid: NEW,
			collection: COLLECTION.bookingMessage,
			value: { text: 'Still here?', createdAt: new Date().toISOString() }
		});

		const { events } = await t.bookings.thread(await t.viewer(PROMOTER), open);
		expect(events.map((event) => event.text)).toEqual(['Free?']);
	});

	it('takes someone out of the threads once they lose bookings.answer, and back in when they get it again', async () => {
		await add(NEW);
		const open = await thread('open');
		const everything = ['page.edit', 'people.manage', 'listing.request', 'presskits.manage', 'shows.manage'];

		await t.sharedSpaces.updatePerson(await admin(), dj.space, NEW, { capabilities: everything });
		expect(members(open)).toEqual([OLD, PROMOTER].sort());
		expect(await threadsOf(NEW)).toEqual([]);

		await t.sharedSpaces.updatePerson(await admin(), dj.space, NEW, {
			capabilities: [...everything, 'bookings.answer']
		});
		expect(members(open)).toEqual([NEW, OLD, PROMOTER].sort());
	});

	it('leaves hidden people out of the threads', async () => {
		const open = await thread('open');
		await add(QUIET);
		expect(members(open)).toEqual([OLD, PROMOTER, QUIET].sort());

		await t.sharedSpaces.setHidden(await admin(), dj.space, QUIET, true);
		expect(members(open)).toEqual([OLD, PROMOTER].sort());
		expect(await roles(open)).toEqual([`performer ${OLD}`, `promoter ${PROMOTER}`]);
	});

	it("never adds or removes a booking's promoter, even when they join the DJ's space", async () => {
		const open = await thread('open');

		await add(PROMOTER);
		expect(members(open)).toEqual([OLD, PROMOTER].sort());
		await remove(PROMOTER);
		expect(members(open)).toEqual([OLD, PROMOTER].sort());
		expect(await roles(open)).toContain(`promoter ${PROMOTER}`);
	});

	it('keeps a DJ in their own threads as its performer, beside the people in their space who answer for them', async () => {
		const neon = await listedDj(t, ADMIN, NEW, { name: 'Neon' });
		const space = await t.sharedSpaces.createDj(await t.viewer(NEW), NEW);

		const open = await t.bookings.start({
			actor: await t.viewer(PROMOTER),
			performerUri: neon,
			show: { title: 'x' },
			message: 'hi'
		});

		await t.sharedSpaces.addPerson(await admin(), space, { did: OLD, role: 'manager' });
		expect(await roles(open)).toEqual([`manager ${OLD}`, `performer ${NEW}`, `promoter ${PROMOTER}`]);

		await t.sharedSpaces.removePerson(await admin(), space, OLD);
		expect(members(open)).toEqual([NEW, PROMOTER].sort());
		expect(await roles(open)).toEqual([`performer ${NEW}`, `promoter ${PROMOTER}`]);

		// Whoever else answers for them, the DJ is never synced out of their own thread.
		const spaces = new ManagerSpaces(t.core, new IndexedRepo(t.directory, t.core.logger, 0));
		await spaces.sync({ uri: neon, skey: space.split('/').at(-1)! }, { pressKits: [], bookings: [] });
		expect(members(open)).toEqual([NEW, PROMOTER].sort());
	});

	it('changes nothing when the spaces already match the people', async () => {
		const open = await thread('open');
		await add(NEW);
		// The audit log writes from the root too.
		await t.audit.idle();
		t.net.failWrites(ROOT, 1);

		await t.teams.syncSpaces(await t.sharedSpaces.live(dj.space));
		await t.teams.syncSpaces(await t.sharedSpaces.live(dj.space));

		// No member write was tried, so the failure is still waiting.
		expect(t.net.failures.get(ROOT)?.count).toBe(1);
		expect(members(open)).toEqual([NEW, OLD, PROMOTER].sort());
		expect(await threadsOf(NEW)).toEqual([open]);
	});

	it('finishes a sync that failed part way on the next reconcile', async () => {
		const open = await thread('open');

		// The space host refuses the thread's member write once, and takes every other.
		let refused = false;

		vi.spyOn(FakeRootClient.prototype, 'putMember').mockImplementation(async ({ space, did, read, write }) => {
			if (space === open && !refused) {
				refused = true;
				throw new Error('space host is down');
			}

			t.net.spaces.get(space)?.members.set(did, { read, write });
		});

		await add(NEW);

		expect(members(open)).toEqual([OLD, PROMOTER].sort());
		expect(await threadsOf(NEW)).toEqual([]);

		await t.sharedSpaces.reconcile();

		expect(members(open)).toEqual([NEW, OLD, PROMOTER].sort());
		expect(await threadsOf(NEW)).toEqual([open]);
	});

	it("fails closed on a thread whose members it can't read, and finishes it on the next reconcile", async () => {
		await add(NEW);
		const open = await thread('open');

		vi.spyOn(FakeRootClient.prototype, 'listMembers').mockImplementation(async (space) => {
			if (space === open) throw new Error('space host is down');

			return [...(t.net.spaces.get(space)?.members.entries() ?? [])].map(([did, access]) => ({ did, ...access }));
		});

		await remove(NEW);

		expect(await threadsOf(NEW)).toEqual([]);
		expect(members(open)).toEqual([NEW, OLD, PROMOTER].sort());

		vi.restoreAllMocks();
		await t.sharedSpaces.reconcile();
		expect(members(open)).toEqual([OLD, PROMOTER].sort());
	});

	describe('a promoter who points their inquiry at another DJ', () => {
		let open: string;
		let other: string;

		beforeEach(async () => {
			open = await thread('open');
			other = await listedDj(t, ADMIN, NEW, { name: 'Other' });

			const [key, inquiry] = t.net.spaceRecords
				.entries()
				.find(([stored]) => stored.startsWith(`${open}|${PROMOTER}|${COLLECTION.bookingInquiry}|`))!;

			t.net.spaceRecords.set(key, { ...inquiry, value: { ...inquiry.value, performer: other } });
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

		it.each([PROMOTER, ROOT])('keeps the DJ the root opened the thread with (%s indexed first)', async (first) => {
			await rebuild(first);

			const { thread: view } = await t.bookings.thread(await t.viewer(PROMOTER), open);
			expect(view.performer?.uri).toBe(dj.uri);
			await t.sharedSpaces.reconcile();
			expect(members(open)).toEqual([OLD, PROMOTER].sort());
			expect(await threadsOf(OLD)).toEqual([open]);
			expect(await threadsOf(NEW)).toEqual([]);
		});

		it("follows nobody's people in a thread whose opening record names no performer", async () => {
			await rebuild(PROMOTER, ({ performer: _performer, ...value }) => value);

			await add(QUIET);
			await t.sharedSpaces.reconcile();
			expect(members(open)).toEqual([OLD, PROMOTER].sort());
			expect(await threadsOf(QUIET)).toEqual([]);
		});
	});

	it("keeps a DJ's backstage and press kit request space to the people who manage their press kits", async () => {
		const root = t.net.client(ROOT);
		const backstage = backstageSpace(ROOT, dj.skey);
		const requests = epkRequestSpace(ROOT, dj.skey);

		for (const [, type] of [
			[backstage, SPACE_TYPE.backstage],
			[requests, SPACE_TYPE.epkRequests]
		] as const)
			await root.createSpace({ spaceType: type, skey: dj.skey, policy: memberSpacePolicy() });

		const access = (space: string) => Object.fromEntries(t.net.spaces.get(space)!.members);

		await add(NEW);
		expect(access(backstage)).toEqual({ [OLD]: { read: true, write: true }, [NEW]: { read: true, write: true } });
		// Nobody granted a press kit reads its requests.
		expect(access(requests)).toEqual({ [OLD]: { read: true, write: false }, [NEW]: { read: true, write: false } });

		await remove(NEW);
		expect(access(backstage)).toEqual({ [OLD]: { read: true, write: true } });
		expect(access(requests)).toEqual({ [OLD]: { read: true, write: false } });
	});

	describe("a project's press kit spaces", () => {
		let project: ProjectView;

		beforeEach(async () => {
			project = await t.projectAdmin.create({
				actor: await admin(),
				profile: {
					name: 'Crew',
					kind: 'solo',
					genres: ['house'],
					location: { city: 'Berlin', country: 'DE', latE6: 52_520_000, lngE6: 13_405_000 }
				},
				managers: [OLD]
			});
		});

		const setManagers = async (managers: string[]) => {
			project = await t.projectAdmin.setManagers({ actor: await admin(), project, managers });
		};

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
