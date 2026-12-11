import { afterEach, beforeEach, expect, it } from 'vitest';
import type { VenueView } from '#lib/server/services/venues.ts';
import { createTestServices } from '#lib/server/testing/core.ts';
import { callRoute, loadRoute } from '#lib/testing/route-event.ts';
import type { RequestView } from '#lib/types.ts';
import type { PageServerData } from './$types';
import { actions, load } from './+page.server.ts';

const ADMIN = 'did:plc:admin';

const DJ = 'did:plc:dj';

const STRANGER = 'did:plc:stranger';

let t: Awaited<ReturnType<typeof createTestServices>>;

let venue: VenueView;

beforeEach(async () => {
	t = await createTestServices({ admins: [ADMIN], capable: [ADMIN, DJ, STRANGER] });
	venue = await t.venues.add(await t.viewer(ADMIN), { name: 'Tresor', address: { country: 'DE' } });
});

afterEach(async () => {
	await t.audit.idle();
	await t.db.destroy();
});

type Key = Pick<RequestView, 'repoDid' | 'rkey'>;

/** The request page's load for `did` (signed out without one) at the request `key`, with `query`. */
const loaded = async (did: string | null, key: Key, query = '') =>
	loadRoute<PageServerData>(load, {
		app: t,
		viewer: did ? await t.viewer(did) : null,
		url: `/dashboard/account/requests/${key.repoDid}/${key.rkey}${query}`,
		params: { did: key.repoDid, rkey: key.rkey }
	});

/** What `did` sends with the `action` at the request `key`: what it returns, or the redirect it rejects with. */
const send = async (action: 'withdraw' | 'revise', did: string, key: Key, fields: Record<string, string> = {}) =>
	callRoute(actions[action], {
		app: t,
		viewer: await t.viewer(did),
		url: `/dashboard/account/requests/${key.repoDid}/${key.rkey}?/${action}`,
		params: { did: key.repoDid, rkey: key.rkey },
		form: fields
	});

/** DJ's claim on Tresor. */
const askClaim = async () =>
	t.requests.submit({
		actor: await t.viewer(DJ),
		kind: 'claim',
		space: venue.space,
		claim: { relationship: 'owner', evidence: 'Our site lists me' },
		message: 'It is me'
	});

it('shows a request just sent', async () => {
	const request = await askClaim();

	expect(await loaded(DJ, request, '?submitted')).toMatchObject({
		request: { uri: request.uri, venue: { name: 'Tresor' } },
		submitted: true
	});
	expect((await loaded(DJ, request)).submitted).toBe(false);
});

it("shows staff anyone's request, and nobody else", async () => {
	const request = await askClaim();

	expect((await loaded(ADMIN, request)).request.uri).toBe(request.uri);
	await expect(loaded(STRANGER, request)).rejects.toMatchObject({ status: 404 });
	await expect(loaded(DJ, { repoDid: DJ, rkey: 'missing' })).rejects.toMatchObject({ status: 404 });
	await expect(loaded(null, request)).rejects.toMatchObject({ status: 303 });
});

it('opens the request of the account its address names when two accounts used the same record key', async () => {
	const own = await askClaim();
	// A record key is only unique within one account's records, so STRANGER's request can have DJ's.
	const twin = { repoDid: STRANGER, rkey: own.rkey, uri: own.uri.replace(`/${DJ}/`, `/${STRANGER}/`) };

	await t.requests.index({
		uri: twin.uri,
		cid: own.cid,
		repoDid: STRANGER,
		value: {
			kind: 'claim',
			space: venue.space,
			claim: { relationship: 'owner', evidence: 'I book the club' },
			createdAt: own.createdAt
		}
	});

	expect((await loaded(DJ, own)).request.uri).toBe(own.uri);
	expect((await loaded(STRANGER, twin)).request.uri).toBe(twin.uri);
	await expect(loaded(DJ, twin)).rejects.toMatchObject({ status: 404 });
});

it('withdraws a request, once', async () => {
	const request = await askClaim();

	expect(await send('withdraw', DJ, request)).toEqual({ success: 'Request withdrawn' });
	expect((await t.requests.byKey(request.repoDid, request.rkey))?.record.withdrawnAt).toBeDefined();

	expect(await send('withdraw', DJ, request)).toMatchObject({
		status: 400,
		data: { error: 'This request has already been decided' }
	});
});

it("revises a claim's evidence, and clears its message when left blank", async () => {
	const request = await askClaim();

	await expect(
		send('revise', DJ, request, { relationship: 'owner', evidence: 'Our door list names me', message: 'Still me' })
	).rejects.toMatchObject({
		status: 303,
		location: `/dashboard/account/requests/${request.repoDid}/${request.rkey}`
	});

	expect((await t.requests.byKey(request.repoDid, request.rkey))?.record).toMatchObject({
		claim: { relationship: 'owner', evidence: 'Our door list names me' },
		message: 'Still me'
	});

	await expect(
		send('revise', DJ, request, { relationship: 'owner', evidence: 'Our door list names me' })
	).rejects.toMatchObject({ status: 303 });

	expect((await t.requests.byKey(request.repoDid, request.rkey))?.record.message).toBeUndefined();
});

it('keeps what was typed and says what to fix in a revised claim', async () => {
	const request = await askClaim();

	expect(await send('revise', DJ, request, { relationship: 'fan', evidence: 'Trust me' })).toMatchObject({
		status: 400,
		data: {
			error: 'Choose how you are connected to the venue',
			values: { relationship: 'fan', evidence: 'Trust me' }
		}
	});
});

it('sends a listing request sent back for changes to staff again, with a note', async () => {
	await t.profiles.save(await t.viewer(DJ), { basics: { name: 'Neon' }, performer: {}, avatar: 'keep', swap: null });
	const profile = (await t.profiles.get(DJ))!;

	const request = await t.requests.submit({
		actor: await t.viewer(DJ),
		kind: 'list',
		listing: { subject: profile.uri, cid: profile.cid }
	});

	await t.requests.decide({
		actor: await t.viewer(ADMIN),
		uri: request.uri,
		outcome: 'changesRequested',
		reason: 'Add a photo'
	});

	await expect(send('revise', DJ, request, { message: 'Added one' })).rejects.toMatchObject({ status: 303 });

	expect(await t.requests.byKey(request.repoDid, request.rkey)).toMatchObject({
		status: 'pending',
		record: { kind: 'list', message: 'Added one' }
	});
});
