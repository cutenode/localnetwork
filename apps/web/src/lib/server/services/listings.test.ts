import * as fc from 'fast-check';
import type { JsonObject } from '@atproto/lex-json';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { COLLECTION } from '#lib/nsid.ts';
import { ADDRESS } from '#lib/places.ts';
import { validateRecord } from '../atproto/lexicons';
import { parseSpaceUri, sharedSpace } from '../atproto/spaces';
import { attributionsIn } from '../testing/attributions';
import { FakeRootClient } from '../testing/fakes';
import { createTestServices, ROOT } from '../testing/core';
import type { ListingFields } from './listings';

const ADMIN = 'did:plc:admin';

const ADA = 'did:plc:ada';

const BO = 'did:plc:bo';

const CY = 'did:plc:cy';

describe('ListingWriter', () => {
	let t: Awaited<ReturnType<typeof createTestServices>>;
	let fields: ListingFields | null;
	let space: string;

	beforeEach(async () => {
		fields = { name: 'Night Shift', fields: { city: 'Berlin' } };
		t = await createTestServices({
			admins: [ADMIN],
			listingSources: { party: { publicFields: async () => fields }, performer: { publicFields: async () => fields } },
			flagOverrides: { spacePages: true }
		});
		space = await t.sharedSpaces.create(await t.viewer(ADA), 'party');
		await t.turnOn(ADA, 'performer');
	});
	afterEach(async () => {
		vi.restoreAllMocks();
		vi.useRealTimers();
		await t.audit.idle();
		await t.db.destroy();
	});

	const listing = (inSpace = space) =>
		t.net.records.get(`${ROOT}|${COLLECTION.listing}|${parseSpaceUri(inSpace)!.skey}`)?.value;

	const list = async () => t.sharedSpaces.setListed(await t.viewer(ADMIN), space, true);

	it('writes listings only while signed-out visitors have spacePages, and takes them down when it goes off', async () => {
		const pages = await createTestServices({
			admins: [ADMIN],
			listingSources: { party: { publicFields: async () => fields } }
		});

		const admin = await pages.viewer(ADMIN);
		const party = await pages.sharedSpaces.create(await pages.viewer(ADA), 'party');
		const written = () => pages.net.records.get(`${ROOT}|${COLLECTION.listing}|${parseSpaceUri(party)!.skey}`)?.value;
		const gates = { enabled: true, everyone: false, percentage: 0, groups: [], dids: [] };

		await pages.sharedSpaces.setListed(admin, party, true);
		await pages.listings.reconcile();
		expect(written()).toBeUndefined();

		// On for one account isn't on for the signed-out visitors a listing sends to the page.
		await pages.flags.updateFlag(admin, 'spacePages', { ...gates, dids: [ADMIN] });
		await pages.listings.reconcile();
		expect(written()).toBeUndefined();

		await pages.flags.updateFlag(admin, 'spacePages', { ...gates, everyone: true });
		await pages.listings.reconcile();
		expect(written()).toBeUndefined();

		await pages.flags.updateFlag(admin, 'spacePages', { ...gates, everyone: true, signedOut: true });
		await pages.listings.reconcile();
		expect(written()).toMatchObject({ kind: 'party', name: 'Night Shift' });

		await pages.flags.updateFlag(admin, 'spacePages', { ...gates, everyone: true, signedOut: true, enabled: false });
		await pages.listings.reconcile();
		expect(written()).toBeUndefined();

		await pages.audit.idle();
		await pages.db.destroy();
	});

	it('has HappyView serving a listing as written by the time listing it returns', async () => {
		const rkey = parseSpaceUri(space)!.skey;
		const uri = `at://${ROOT}/${COLLECTION.listing}/${rkey}`;
		// Jetstream stays quiet, so only the writer's own wait gets HappyView to read the listing.
		t.net.onRecord = async () => {};

		await list();
		const { records } = await t.directory.query('getRecords', { uris: [uri] });
		expect(records.map((record) => record.cid)).toEqual([
			t.net.records.get(`${ROOT}|${COLLECTION.listing}|${rkey}`)?.cid
		]);
	});

	it("writes nothing for a space staff haven't listed", async () => {
		await t.sharedSpaces.addPerson(await t.viewer(ADMIN), space, { did: BO, role: 'cohost' });

		expect(listing()).toBeUndefined();
	});

	it('lists only the people in a listed role who have not hidden, never what else the space holds', async () => {
		const admin = await t.viewer(ADMIN);
		await t.sharedSpaces.addPerson(admin, space, { did: BO, role: 'door' });
		await t.sharedSpaces.addPerson(admin, space, { did: CY, role: 'cohost', hidden: true });
		await t.spaceJoins.invite(await t.viewer(ADA), space, { did: 'did:plc:di', role: 'host' });
		await list();

		const record = listing()!;
		expect(record).toMatchObject({
			$type: COLLECTION.listing,
			kind: 'party',
			name: 'Night Shift',
			fields: { city: 'Berlin' },
			people: [{ did: ADA, role: 'host' }]
		});
		expect(() => validateRecord(COLLECTION.listing, record)).not.toThrow();
		expect(JSON.stringify(record)).not.toMatch(/capabilit|via|did:plc:di|did:plc:bo|did:plc:cy/);

		// Cy stops hiding and the listing follows.
		await t.sharedSpaces.setHidden(await t.viewer(CY), space, CY, false);
		expect(listing()?.people).toEqual([
			{ did: ADA, role: 'host' },
			{ did: CY, role: 'cohost' }
		]);
	});

	it('lists a performer as an act, and takes the listing down once unlisted or with nothing to show', async () => {
		const act = await t.sharedSpaces.create(await t.viewer(ADA), 'performer');
		await t.sharedSpaces.setListed(await t.viewer(ADMIN), act, true);
		expect(listing(act)).toMatchObject({ kind: 'act', people: [{ did: ADA, role: 'member' }] });

		await t.sharedSpaces.setListed(await t.viewer(ADMIN), act, false);
		expect(listing(act)).toBeUndefined();

		await list();
		fields = null;
		await t.listings.refresh(space);
		expect(listing()).toBeUndefined();
	});

	/** The attributions `inSpace` has for its listing record, oldest first. */
	const listingLog = async (inSpace = space) =>
		(await attributionsIn(t.core, inSpace)).flatMap(({ identity, entry }) =>
			entry.record.includes(`/${COLLECTION.listing}/`) ? [{ identity, ...entry }] : []
		);

	it('logs each listing write and delete under whoever caused it, and the root for the hourly check', async () => {
		const uri = `at://${ROOT}/${COLLECTION.listing}/${parseSpaceUri(space)!.skey}`;
		await list();
		const created = t.net.records.get(`${ROOT}|${COLLECTION.listing}|${parseSpaceUri(space)!.skey}`)!.cid;
		// Ada hides, so the listing drops her, and its attribution says she was hidden.
		await t.sharedSpaces.setHidden(await t.viewer(ADA), space, ADA, true);
		const hidden = t.net.records.get(`${ROOT}|${COLLECTION.listing}|${parseSpaceUri(space)!.skey}`)!.cid;
		fields = { name: 'Night Shift 2' };
		await t.listings.reconcile();
		const renamed = t.net.records.get(`${ROOT}|${COLLECTION.listing}|${parseSpaceUri(space)!.skey}`)!.cid;
		await t.sharedSpaces.setListed(await t.viewer(ADMIN), space, false);

		const at = { identity: space, record: uri, via: 'root' };

		expect(await listingLog()).toEqual([
			{ ...at, cid: created, action: 'create', author: ADMIN, staff: true },
			{ ...at, cid: hidden, action: 'update', author: ADA, hidden: true },
			{ ...at, cid: renamed, action: 'update', author: ROOT },
			{ ...at, action: 'delete', author: ADMIN, staff: true }
		]);
	});

	it('logs the listing of a space listed from the start under whoever started it', async () => {
		const party = await t.sharedSpaces.create(await t.viewer(BO), 'party', { listed: true });

		expect(await listingLog(party)).toEqual([
			expect.objectContaining({ identity: party, action: 'create', author: BO })
		]);
	});

	it("doesn't write a listing that hasn't changed", async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		await list();
		const first = listing()?.updatedAt;
		vi.setSystemTime(Date.now() + 60_000);

		await t.sharedSpaces.setHidden(await t.viewer(ADA), space, ADA, false);
		await t.listings.refresh(space);
		await t.listings.reconcile();
		expect(listing()?.updatedAt).toBe(first);

		fields = { name: 'Night Shift 2' };
		await t.listings.refresh(space);
		expect(listing()).toMatchObject({ name: 'Night Shift 2' });
		expect(listing()?.updatedAt).not.toBe(first);
	});

	it('leaves out what the public fields say of someone hidden, and keeps the rest', async () => {
		const link = { kind: 'website', url: 'https://nightshift.test' };
		await t.sharedSpaces.addPerson(await t.viewer(ADMIN), space, { did: BO, role: 'cohost' });
		await list();
		fields = {
			name: 'Night Shift',
			fields: {
				credits: [BO, CY],
				basics: {
					name: 'Night Shift',
					bio: `With ${BO}`,
					location: { $type: ADDRESS, locality: `Near ${BO}`, country: 'DE' },
					links: [link, { kind: 'bluesky', url: `https://bsky.app/profile/${BO}` }]
				}
			}
		};
		await t.listings.refresh(space);
		// Nobody's hidden, so it says all of it.
		expect(listing()?.fields).toEqual(fields.fields);

		await t.sharedSpaces.setHidden(await t.viewer(BO), space, BO, true);

		expect(listing()).toMatchObject({ name: 'Night Shift', people: [{ did: ADA, role: 'host' }] });
		expect(listing()?.fields).toEqual({ credits: [CY], basics: { name: 'Night Shift', links: [link] } });
		expect(() => validateRecord(COLLECTION.listing, listing()!)).not.toThrow();
	});

	it("takes the listing down when it can't be written without naming someone hidden, and puts it back once it can", async () => {
		await t.sharedSpaces.addPerson(await t.viewer(ADMIN), space, { did: BO, role: 'cohost', hidden: true });
		await list();
		expect(listing()).toBeDefined();

		fields = { name: `Night Shift with ${BO}` };
		await t.listings.refresh(space);
		expect(listing()).toBeUndefined();
		expect(await listingLog()).toEqual([
			expect.objectContaining({ action: 'create' }),
			expect.objectContaining({ action: 'delete' })
		]);

		fields = { name: 'Night Shift' };
		await t.listings.refresh(space);
		expect(listing()).toMatchObject({ name: 'Night Shift' });
	});

	it('writes over the listing it read, reading it again once if it changed in between', async () => {
		await list();
		fields = { name: 'Renamed' };
		vi.spyOn(FakeRootClient.prototype, 'getRecord').mockResolvedValueOnce(null);

		await t.listings.refresh(space);
		expect(listing()).toMatchObject({ name: 'Renamed' });

		fields = { name: 'Renamed again' };
		vi.spyOn(FakeRootClient.prototype, 'getRecord').mockResolvedValue(null);
		await t.listings.refresh(space);
		expect(listing()).toMatchObject({ name: 'Renamed' });
	});

	it('puts back a listing that drifted, and deletes listings of spaces that are gone', async () => {
		await list();
		const root = t.net.client(ROOT);
		const rkey = parseSpaceUri(space)!.skey;
		await root.putRecord({ collection: COLLECTION.listing, rkey, record: { ...listing()!, name: 'Edited' } });
		await root.putRecord({ collection: COLLECTION.listing, rkey: '3gone', record: listing()! });
		// A space the index hasn't caught up with yet keeps its listing.
		const unindexed = await t.sharedSpaces.create(await t.viewer(ADA), 'venue');
		await t.db.deleteFrom('sharedSpace').where('spaceUri', '=', unindexed).execute();
		await root.putRecord({ collection: COLLECTION.listing, rkey: parseSpaceUri(unindexed)!.skey, record: listing()! });

		await t.listings.reconcile();

		expect(listing()).toMatchObject({ name: 'Night Shift' });
		expect(t.net.records.has(`${ROOT}|${COLLECTION.listing}|3gone`)).toBe(false);
		expect(listing(unindexed)).toBeDefined();
	});

	it('puts back a deleted listing, and keeps checking the rest when one write fails', async () => {
		await list();
		const other = await t.sharedSpaces.create(await t.viewer(ADA), 'party');
		await t.sharedSpaces.setListed(await t.viewer(ADMIN), other, true);

		for (const listed of [space, other])
			t.net.records.delete(`${ROOT}|${COLLECTION.listing}|${parseSpaceUri(listed)!.skey}`);

		t.net.failWrites(ROOT, 1);
		await t.listings.reconcile();
		expect([listing(), listing(other)].filter(Boolean)).toHaveLength(1);

		await t.listings.reconcile();
		expect([listing(), listing(other)]).toEqual([
			expect.objectContaining({ name: 'Night Shift' }),
			expect.objectContaining({ name: 'Night Shift' })
		]);
	});

	it('unlists a space whose listing is already gone, and writes it again once listed again', async () => {
		const admin = await t.viewer(ADMIN);
		await list();
		t.net.records.delete(`${ROOT}|${COLLECTION.listing}|${parseSpaceUri(space)!.skey}`);

		await t.sharedSpaces.setListed(admin, space, false);
		expect(listing()).toBeUndefined();

		await list();
		expect(listing()).toMatchObject({ name: 'Night Shift' });
	});

	it('logs a refresh whose write fails, leaving the listing for the next one', async () => {
		await list();
		fields = { name: 'Renamed' };

		t.net.failWrites(ROOT, 1);
		await t.listings.refresh(space);
		expect(listing()).toMatchObject({ name: 'Night Shift' });

		await t.listings.refresh(space);
		expect(listing()).toMatchObject({ name: 'Renamed' });
	});

	it('runs a burst of refreshes that come in while one runs as one more, with what the space has by then', async () => {
		await list();
		let entered!: () => void;
		let release!: () => void;
		const reached = new Promise<void>((resolve) => (entered = resolve));
		const held = new Promise<void>((resolve) => (release = resolve));

		// Holds the running refresh where it reads the published listing, then answers as the root's repo would.
		vi.spyOn(FakeRootClient.prototype, 'getRecord').mockImplementationOnce(async ({ collection, rkey }) => {
			entered();
			await held;

			return t.net.records.get(`${ROOT}|${collection}|${rkey}`) ?? null;
		});
		const put = vi.spyOn(FakeRootClient.prototype, 'putRecord');

		fields = { name: 'Renamed' };
		const running = t.listings.refresh(space);
		await reached;
		const next = t.listings.refresh(space);
		expect(t.listings.refresh(space)).toBe(next);
		expect(next).not.toBe(running);

		fields = { name: 'Final' };
		release();
		await Promise.all([running, next]);
		// The running one read its fields before the burst, so it writes those, then the burst writes once.
		expect(listing()).toMatchObject({ name: 'Final' });
		expect(put.mock.calls.map(([input]) => input.record.name)).toEqual(['Renamed', 'Final']);
	});

	it("does nothing for a space that isn't a space URI", async () => {
		await expect(t.listings.refresh('not a space')).resolves.toBeUndefined();
		expect([...t.net.records.keys()].filter((key) => key.includes(COLLECTION.listing))).toEqual([]);
	});

	it('takes the listing down with a space that is gone', async () => {
		await list();

		await t.sharedSpaces.forget(space);

		expect(listing()).toBeUndefined();
	});

	it("follows the space's people as they sync", async () => {
		await list();
		const now = new Date().toISOString();

		const person = {
			subject: BO,
			role: 'host',
			capabilities: [],
			hidden: false,
			via: 'staff',
			createdAt: now,
			updatedAt: now
		};

		await t.sharedSpaces.index({ space, collection: COLLECTION.person, rkey: BO, value: person });
		await t.listings.refresh(space);

		expect(listing()?.people).toEqual([
			{ did: ADA, role: 'host' },
			{ did: BO, role: 'host' }
		]);
	});

	it('never lets a hidden person into a listing, whoever is in the space', async () => {
		const roles = ['host', 'cohost', 'door'];
		const dids = ['did:plc:p1', 'did:plc:p2', 'did:plc:p3', 'did:plc:p4'];
		const personArb = fc.record({ role: fc.constantFrom(...roles), hidden: fc.boolean() });
		let n = 0;

		await fc.assert(
			fc.asyncProperty(fc.dictionary(fc.constantFrom(...dids), personArb), fc.boolean(), async (people, credits) => {
				const party = sharedSpace(ROOT, 'party', `3prop${(n += 1)}`);
				const now = new Date().toISOString();
				const status = { listed: true, createdBy: ADA, createdAt: now };
				fields = { name: 'Prop', ...(credits && { fields: { credits: dids } }) };

				await t.sharedSpaces.index({ space: party, collection: COLLECTION.listingStatus, rkey: 'self', value: status });

				for (const [did, { role, hidden }] of Object.entries(people)) {
					const value: JsonObject = {
						subject: did,
						role,
						capabilities: [],
						hidden,
						via: 'staff',
						createdAt: now,
						updatedAt: now
					};

					await t.sharedSpaces.index({ space: party, collection: COLLECTION.person, rkey: did, value });
				}

				await t.listings.refresh(party);
				const written = JSON.stringify(listing(party) ?? {});
				const hidden = Object.entries(people).filter(([, person]) => person.hidden);

				expect(hidden.filter(([did]) => written.includes(did))).toEqual([]);

				const listed = Object.entries(people)
					.filter(([, person]) => !person.hidden && person.role !== 'door')
					.toSorted(([a], [b]) => a.localeCompare(b))
					.map(([did, { role }]) => ({ did, role }));

				expect(listing(party)?.people).toEqual(listed);
				// Credits only lose whoever is hidden.
				const credited = dids.filter((did) => !people[did]?.hidden);

				expect(listing(party)?.fields).toEqual(credits ? { credits: credited } : undefined);
			})
		);
	});
});

describe("an act's listing", () => {
	let t: Awaited<ReturnType<typeof createTestServices>>;

	beforeEach(async () => {
		t = await createTestServices({ admins: [ADMIN], flagOverrides: { spacePages: true } });
		await t.turnOn(ADA, 'performer');
	});
	afterEach(async () => {
		await t.audit.idle();
		await t.db.destroy();
	});

	const listing = (space: string) =>
		t.net.records.get(`${ROOT}|${COLLECTION.listing}|${parseSpaceUri(space)!.skey}`)?.value;

	it("shows its public sections, a root-held avatar, and the managers who haven't hidden", async () => {
		const admin = await t.viewer(ADMIN);
		const basics = { name: 'Crew', bio: 'Two of us' };
		const performer = { genres: ['techno'] };
		const space = await t.sharedSpaces.createAct(await t.viewer(ADA), { form: 'duo', basics, performer });
		const swap = t.net.spaceRecords.get(`${space}|${ROOT}|${COLLECTION.performer}|self`)!.cid;
		const avatar = { upload: { bytes: new Uint8Array([7]), mimeType: 'image/png' } };
		await t.sharedSpaces.updatePage(await t.viewer(ADA), space, { form: 'duo', basics, performer, avatar, swap });
		await t.sharedSpaces.addPerson(admin, space, { did: BO, role: 'manager', hidden: true });
		await t.sharedSpaces.addPerson(admin, space, { did: CY, role: 'manager' });
		await t.sharedSpaces.setListed(admin, space, true);

		const record = listing(space)!;
		const cid = [...t.net.blobs.keys()].at(-1)!;
		const blob = { $type: 'blob', ref: { $link: cid }, mimeType: 'image/png', size: 1 };
		expect(record).toEqual({
			$type: COLLECTION.listing,
			kind: 'act',
			name: 'Crew',
			fields: { form: 'duo', basics: { ...basics, avatar: blob }, performer },
			langs: ['en'],
			people: [{ did: ADA, role: 'member' }],
			managers: [CY],
			updatedAt: expect.any(String)
		});
		expect(() => validateRecord(COLLECTION.listing, record)).not.toThrow();
		// The root can write a public record holding the avatar because it uploaded the blob itself.
		expect(t.net.blobHolders.get(cid)).toContain(ROOT);
	});

	it("never lists a DJ's own space as an act", async () => {
		const space = await t.sharedSpaces.create(await t.viewer(ADA), 'performer');
		const at = new Date().toISOString();
		const subject = { $type: `${COLLECTION.performer}#dj`, did: ADA };
		const value = { $type: COLLECTION.performer, subject, createdAt: at, updatedAt: at };
		await t.sharedSpaces.index({ space, collection: COLLECTION.performer, rkey: 'self', value });
		await t.sharedSpaces.setListed(await t.viewer(ADMIN), space, true);

		expect(listing(space)).toBeUndefined();
	});
});
