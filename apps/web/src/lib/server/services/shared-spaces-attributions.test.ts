import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { COLLECTION } from '#lib/nsid.ts';
import { spaceRecordUri } from '../atproto/spaces';
import { attributionsIn } from '../testing/attributions';
import { createTestServices, ROOT } from '../testing/core';
import { BERLIN } from '../testing/performers';

const ADMIN = 'did:plc:admin';

/** Starts the party. */
const ADA = 'did:plc:ada';

/** A host of it, hidden. */
const BO = 'did:plc:bo';

/** Outside it, then invited or let in. */
const CY = 'did:plc:cy';

/** Every write made for a party or venue gets an attribution in its space (decisions Q28a and Q9a). */
describe('SharedSpaces attributions', () => {
	let t: Awaited<ReturnType<typeof createTestServices>>;
	let party: string;

	beforeEach(async () => {
		t = await createTestServices({ admins: [ADMIN], capable: [ADMIN, ADA, BO, CY] });
		party = await t.parties.start(await t.viewer(ADA), {
			basics: { name: 'Night Shift' },
			avatar: 'keep',
			publish: true
		});
		await t.sharedSpaces.addPerson(await t.viewer(ADMIN), party, { did: BO, role: 'host', hidden: true });
	});

	afterEach(async () => {
		await t.audit.idle();
		await t.db.destroy();
	});

	/** The writes attributed in `space`, in the order they were written. */
	const entries = (space = party) => attributionsIn(t.core, space);

	/** The entries written since `before` of them were. */
	const since = async (before: number) => (await entries()).slice(before);

	const record = (collection: string, rkey: string) => spaceRecordUri(party, ROOT, collection, rkey);

	const page = () => t.net.spaceRecords.get(`${party}|${ROOT}|${COLLECTION.party}|self`)!;

	const save = async (did: string, name: string) =>
		t.parties.updatePage(await t.viewer(did), party, {
			basics: { name, location: BERLIN },
			avatar: 'keep',
			publish: true,
			swap: page().cid
		});

	it('names whoever started a party for its page, their place in it and its listing status', async () => {
		expect((await entries()).slice(0, 3)).toEqual([
			{
				identity: party,
				entry: {
					record: record(COLLECTION.listingStatus, 'self'),
					cid: expect.any(String),
					action: 'create',
					via: 'root',
					author: ADA
				}
			},
			{
				identity: party,
				entry: {
					record: record(COLLECTION.person, ADA),
					cid: expect.any(String),
					action: 'create',
					via: 'root',
					author: ADA
				}
			},
			{
				identity: party,
				entry: {
					record: record(COLLECTION.party, 'self'),
					cid: expect.any(String),
					action: 'create',
					via: 'root',
					author: ADA
				}
			}
		]);
	});

	it('names staff as staff for adding someone, and someone hidden as hidden for their page edit', async () => {
		const [added] = (await entries()).slice(3);
		const before = (await entries()).length;

		await save(BO, 'Night Shift Two');

		expect(added).toEqual({
			identity: party,
			entry: {
				record: record(COLLECTION.person, BO),
				cid: expect.any(String),
				action: 'create',
				via: 'root',
				author: ADMIN,
				staff: true
			}
		});
		expect(await since(before)).toEqual([
			{
				identity: party,
				entry: {
					record: record(COLLECTION.party, 'self'),
					cid: page().cid,
					action: 'update',
					via: 'root',
					author: BO,
					hidden: true
				}
			}
		]);
	});

	it('names staff as staff for a page edit and listing, and a member by name for theirs', async () => {
		const before = (await entries()).length;

		await save(ADA, 'Night Shift Two');
		await save(ADMIN, 'Night Shift Three');
		await t.sharedSpaces.setListed(await t.viewer(ADMIN), party, true);

		expect((await since(before)).map(({ entry }) => entry)).toEqual([
			expect.objectContaining({ record: record(COLLECTION.party, 'self'), action: 'update', author: ADA }),
			expect.objectContaining({
				record: record(COLLECTION.party, 'self'),
				action: 'update',
				author: ADMIN,
				staff: true
			}),
			expect.objectContaining({
				record: record(COLLECTION.listingStatus, 'self'),
				action: 'update',
				author: ADMIN,
				staff: true
			})
		]);
		expect((await since(before))[0].entry).not.toHaveProperty('staff');
	});

	it('names who changed, hid or removed someone', async () => {
		const before = (await entries()).length;

		await t.sharedSpaces.updatePerson(await t.viewer(ADA), party, BO, { role: 'cohost' });
		await t.sharedSpaces.setHidden(await t.viewer(ADA), party, ADA, true);
		// Showing again is still a hidden person's write, so it never names them in public.
		await t.sharedSpaces.setHidden(await t.viewer(BO), party, BO, false);
		await t.sharedSpaces.removePerson(await t.viewer(ADA), party, BO);

		expect((await since(before)).map(({ entry }) => entry)).toEqual([
			{ record: record(COLLECTION.person, BO), cid: expect.any(String), action: 'update', via: 'root', author: ADA },
			{
				record: record(COLLECTION.person, ADA),
				cid: expect.any(String),
				action: 'update',
				via: 'root',
				author: ADA,
				hidden: true
			},
			{
				record: record(COLLECTION.person, BO),
				cid: expect.any(String),
				action: 'update',
				via: 'root',
				author: BO,
				hidden: true
			},
			{ record: record(COLLECTION.person, BO), action: 'delete', via: 'root', author: ADA, hidden: true }
		]);
	});

	it('names who invited, made a link, and let someone in, hidden as they are', async () => {
		const before = (await entries()).length;

		await t.spaceJoins.invite(await t.viewer(BO), party, { did: CY, role: 'door' });
		await t.spaceJoins.revokeInvite(await t.viewer(ADA), party, CY);
		const { rkey } = await t.spaceJoins.createLink(await t.viewer(ADA), party, { role: 'door' });
		await t.spaceJoins.requestToJoin(await t.viewer(CY), party, { hidden: false });
		await t.spaceJoins.approve(await t.viewer(BO), party, CY, 'door');

		expect((await since(before)).map(({ entry }) => entry)).toEqual([
			{
				record: record(COLLECTION.invite, CY),
				cid: expect.any(String),
				action: 'create',
				via: 'root',
				author: BO,
				hidden: true
			},
			{ record: record(COLLECTION.invite, CY), action: 'delete', via: 'root', author: ADA },
			{
				record: record(COLLECTION.inviteLink, rkey),
				cid: expect.any(String),
				action: 'create',
				via: 'root',
				author: ADA
			},
			{
				record: record(COLLECTION.joinRequest, CY),
				cid: expect.any(String),
				action: 'create',
				via: 'root',
				author: CY
			},
			{
				record: record(COLLECTION.person, CY),
				cid: expect.any(String),
				action: 'create',
				via: 'root',
				author: BO,
				hidden: true
			},
			{ record: record(COLLECTION.joinRequest, CY), action: 'delete', via: 'root', author: BO, hidden: true }
		]);
	});

	it("writes none for a DJ's own space, which isn't an identity", async () => {
		await t.profiles.save(await t.viewer(CY), {
			basics: { name: 'Cy', location: BERLIN },
			performer: { genres: ['techno'] },
			takesInquiries: true,
			avatar: 'keep',
			swap: null
		});
		const space = await t.sharedSpaces.createDj(await t.viewer(CY), CY);
		await t.sharedSpaces.addPerson(await t.viewer(ADMIN), space, { did: ADA, role: 'manager' });

		expect(await entries(space)).toEqual([]);
	});
});
