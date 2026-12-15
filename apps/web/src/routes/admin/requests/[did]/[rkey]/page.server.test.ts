import { afterEach, beforeEach, expect, it } from 'vitest';
import { COLLECTION } from '#lib/nsid.ts';
import { ADDRESS } from '#lib/places.ts';
import { performerUri } from '#lib/server/performer-uri.ts';
import { HappyViewClient } from '#lib/server/happyview/client.ts';
import { IndexedRepo } from '#lib/server/happyview/indexed.ts';
import { silentLogger } from '#lib/server/logger.ts';
import { RequestService } from '#lib/server/services/requests.ts';
import type { VenueView } from '#lib/server/services/venues.ts';
import { VerificationService } from '#lib/server/services/verifications.ts';
import { createTestServices, ROOT } from '#lib/server/testing/core.ts';
import { callRoute, loadRoute, type RouteEventInit } from '#lib/testing/route-event.ts';
import type { RequestView } from '#lib/types.ts';
import type { PageServerData } from './$types';
import { actions, load } from './+page.server.ts';

const ADMIN = 'did:plc:admin';

const MOD = 'did:plc:mod';

const DJ = 'did:plc:dj';

const MC = 'did:plc:mc';

let t: Awaited<ReturnType<typeof createTestServices>>;

/** The requests, taking claims on unclaimed DJs through a stand-in for their service, which takes every claim. */
let requests: RequestService;

let tresor: VenueView;

beforeEach(async () => {
	t = await createTestServices({ admins: [ADMIN], capable: [ADMIN, MOD, DJ, MC] });
	await t.staff.grant(await t.viewer(ADMIN), MOD, 'moderator');
	tresor = await t.venues.add(await t.viewer(ADMIN), {
		name: 'Tresor',
		address: { country: 'DE', locality: 'Berlin' }
	});

	const glow = async () => ({ name: 'Glow' });

	requests = new RequestService(t.core, t.profiles, t.djListings, t.venues, t.sharedSpaces, {
		check: glow,
		approve: glow,
		byUri: async () => null
	});
});

afterEach(async () => {
	await t.audit.idle();
	await t.db.destroy();
});

/** The request's page as `did` sees it, with `init` on top. */
const as = async (did: string, request: RequestView, init: RouteEventInit = {}): Promise<RouteEventInit> => ({
	app: { ...t, requests },
	viewer: await t.viewer(did),
	url: `/admin/requests/${request.repoDid}/${request.rkey}`,
	params: { did: request.repoDid, rkey: request.rkey },
	...init
});

/** `did`'s claim on an unclaimed DJ, with `relationship` to them. */
const claimAs = async (did: string, relationship: string) =>
	requests.submit({
		actor: await t.viewer(did),
		kind: 'claim',
		performer: performerUri(ROOT, { kind: 'unclaimed', rkey: `3k${did.slice(-2)}` }),
		claim: { relationship, evidence: 'Same handle on the flyer' }
	});

/** `did`'s claim on Tresor. */
const claimTresor = async (did = DJ) =>
	requests.submit({
		actor: await t.viewer(did),
		kind: 'claim',
		space: tresor.space,
		claim: { relationship: 'owner', evidence: 'I run the door and the bookings.' }
	});

/** Approves `request` as the moderator. */
const approve = async (request: RequestView) =>
	requests.decide({ actor: await t.viewer(MOD), uri: request.uri, outcome: 'approved' });

/** The DJ's profile with the DJ section on, saved over whatever they had. */
async function saveDjProfile(name: string) {
	const current = await t.profiles.get(DJ);

	await t.profiles.save(await t.viewer(DJ), {
		basics: { name, location: { $type: ADDRESS, locality: 'Berlin', country: 'DE' } },
		performer: { genres: ['techno'] },
		avatar: 'keep',
		swap: current?.cid ?? null
	});

	return (await t.profiles.get(DJ))!;
}

/** The DJ's request to be listed in Find DJs. */
async function askToList() {
	const current = await saveDjProfile('Neon');

	return requests.submit({
		actor: await t.viewer(DJ),
		kind: 'list',
		listing: { subject: current.uri, cid: current.cid },
		message: 'Please list me'
	});
}

it('shows a claim with what else the requester asked, and what the last decision did', async () => {
	const other = await claimAs(DJ, 'self');
	const request = await claimTresor();

	const data = await loadRoute<PageServerData>(
		load,
		await as(MOD, request, { url: `/admin/requests/${request.repoDid}/${request.rkey}?decided=rejected` })
	);

	expect(data.request).toMatchObject({ uri: request.uri, venue: { name: 'Tresor' } });
	expect(data).toMatchObject({ listing: null, verification: null, decided: 'Rejected' });
	expect(data.history.map((item) => item.uri)).toEqual([other.uri]);
	expect(data.trail.map((entry) => entry.action)).toEqual(['request.submit']);
});

it('shows an admin whether the account behind an approved claim on an unclaimed DJ, as them or a member, is verified', async () => {
	const self = await claimAs(DJ, 'self');
	const member = await claimAs(MC, 'member');
	await approve(self);
	await approve(member);

	const data = await loadRoute<PageServerData>(load, await as(ADMIN, self));

	expect(await data.verification).toBe('unverified');
	expect(await (await loadRoute<PageServerData>(load, await as(ADMIN, member))).verification).toBe('unverified');
});

it("offers no verification to a moderator, for a manager's claim, an owner's, or a claim still pending", async () => {
	const self = await claimAs(DJ, 'self');
	const manager = await claimAs(MC, 'manager');
	const venue = await claimTresor(MC);
	await approve(self);
	await approve(manager);
	await approve(venue);
	const pending = await claimAs(MOD, 'self');

	expect((await loadRoute<PageServerData>(load, await as(MOD, self))).verification).toBeNull();
	expect((await loadRoute<PageServerData>(load, await as(ADMIN, manager))).verification).toBeNull();
	expect((await loadRoute<PageServerData>(load, await as(ADMIN, venue))).verification).toBeNull();
	expect((await loadRoute<PageServerData>(load, await as(ADMIN, pending))).verification).toBeNull();
});

it('reads no verification while HappyView is down, rather than calling the account unverified', async () => {
	const self = await claimAs(DJ, 'self');
	await approve(self);

	const down = new VerificationService(
		t.core,
		new IndexedRepo(
			new HappyViewClient({ url: 'http://happyview.test', fetch: async () => new Response('down', { status: 503 }) }),
			silentLogger,
			0
		),
		t.performerRegistry,
		{ resolve: async () => ({ handle: null }) }
	);

	const data = await loadRoute<PageServerData>(
		load,
		await as(ADMIN, self, { app: { ...t, requests, verifications: down } })
	);

	expect(await data.verification).toBeNull();
});

it('shows staff a request to be listed with the profile as it is now', async () => {
	const request = await askToList();

	const data = await loadRoute<PageServerData>(load, await as(MOD, request));

	expect(data.listing).toMatchObject({ profile: { did: DJ }, changed: false, listed: false });

	await saveDjProfile('Neon (live)');
	await approve(request);

	expect((await loadRoute<PageServerData>(load, await as(MOD, request))).listing).toMatchObject({
		changed: true,
		listed: true
	});
});

it('shows a request to be listed from a DJ whose profile is gone', async () => {
	const request = await askToList();
	await t.net.client(DJ).deleteRecord({ collection: COLLECTION.profile, rkey: 'self' });

	expect((await loadRoute<PageServerData>(load, await as(MOD, request))).listing).toMatchObject({
		profile: null,
		changed: false
	});
});

it("reviews a request to be listed that sync brought without naming what to list as the DJ's own", async () => {
	await saveDjProfile('Neon');
	const uri = `${t.spaces.moderation}/${DJ}/${COLLECTION.request}/3knolisting`;

	await requests.index({
		uri,
		cid: 'bafyreie5737gdxlw5i64vzichcalba3z2v5n6icifvyo7ipnipabgjp3ny',
		repoDid: DJ,
		value: { kind: 'list', createdAt: '2026-11-01T00:00:00.000Z' }
	});

	const request = (await requests.get(uri))!;

	expect((await loadRoute<PageServerData>(load, await as(MOD, request))).listing).toMatchObject({
		profile: { did: DJ },
		changed: true,
		listed: false
	});
});

it("answers 404 for a request that isn't there, on the page and when deciding", async () => {
	const init = {
		app: { ...t, requests },
		url: `/admin/requests/${DJ}/3mnothere`,
		params: { did: DJ, rkey: '3mnothere' }
	};

	await expect(loadRoute<PageServerData>(load, { ...init, viewer: await t.viewer(MOD) })).rejects.toMatchObject({
		status: 404
	});
	await expect(
		callRoute(actions.decide, { ...init, viewer: await t.viewer(MOD), form: { outcome: 'approved' } })
	).rejects.toMatchObject({ status: 404, body: { message: 'Request not found' } });
});

it('opens and decides the request of the account its address names when two used the same record key', async () => {
	const own = await claimTresor();
	// A record key is only unique within one account's records, so MC's request can have DJ's.
	const twin: RequestView = { ...own, repoDid: MC, uri: own.uri.replace(`/${DJ}/`, `/${MC}/`) };

	await t.requests.index({
		uri: twin.uri,
		cid: own.cid,
		repoDid: MC,
		value: {
			kind: 'claim',
			space: tresor.space,
			claim: { relationship: 'owner', evidence: 'I book the club.' },
			createdAt: own.createdAt
		}
	});

	expect((await loadRoute<PageServerData>(load, await as(MOD, own))).request.uri).toBe(own.uri);
	expect((await loadRoute<PageServerData>(load, await as(MOD, twin))).request.uri).toBe(twin.uri);

	await expect(
		callRoute(actions.decide, await as(MOD, twin, { form: { outcome: 'rejected', reason: 'Duplicate' } }))
	).rejects.toMatchObject({ status: 303 });
	expect((await t.requests.get(twin.uri))?.status).toBe('rejected');
	expect((await t.requests.get(own.uri))?.status).toBe('pending');
});

it('asks for a decision when none was chosen', async () => {
	const request = await claimTresor();

	expect(await callRoute(actions.decide, await as(MOD, request, { form: { outcome: 'maybe' } }))).toEqual({
		error: 'Choose a decision'
	});
	expect((await t.requests.get(request.uri))?.status).toBe('pending');
});

it("moves on to the oldest request waiting that the moderator didn't file themselves", async () => {
	const first = await claimTresor(DJ);
	await claimTresor(MOD);
	const next = await claimAs(MC, 'self');

	await expect(
		callRoute(actions.decide, await as(MOD, first, { form: { outcome: 'rejected', reason: 'Duplicate' } }))
	).rejects.toMatchObject({ status: 303, location: `/admin/requests/${next.repoDid}/${next.rkey}?decided=rejected` });
	expect((await t.requests.get(first.uri))?.decision?.reason).toBe('Duplicate');

	await expect(callRoute(actions.decide, await as(MOD, next, { form: { outcome: 'approved' } }))).rejects.toMatchObject(
		{ status: 303, location: '/admin/requests?decided=claimed' }
	);
});

it('says a DJ was listed once their request to be listed is approved', async () => {
	const request = await askToList();

	await expect(
		callRoute(actions.decide, await as(MOD, request, { form: { outcome: 'approved' } }))
	).rejects.toMatchObject({ status: 303, location: '/admin/requests?decided=listed' });
	expect(await t.djListings.get(DJ)).not.toBeNull();
});

it('keeps the moderator on the request when the decision is refused', async () => {
	const request = await claimTresor();
	await approve(request);

	const form = { outcome: 'rejected', reason: 'Changed my mind' };

	expect(await callRoute(actions.decide, await as(MOD, request, { form }))).toMatchObject({
		status: 400,
		data: { error: 'This request is not waiting for review' }
	});
	expect((await t.requests.get(request.uri))?.status).toBe('approved');
});

it("shows staff a venue claim with the venue's name, and says the claimant was added as an owner", async () => {
	const request = await claimTresor();

	const page = await loadRoute<PageServerData>(load, await as(MOD, request));
	expect(page.request).toMatchObject({ venue: { key: tresor.skey, name: 'Tresor' } });

	await expect(
		callRoute(actions.decide, await as(MOD, request, { form: { outcome: 'approved' } }))
	).rejects.toMatchObject({ status: 303, location: '/admin/requests?decided=owner' });
	expect((await t.sharedSpaces.people(tresor.space, await t.viewer(MOD))).map(({ did, role }) => [did, role])).toEqual([
		[DJ, 'owner']
	]);
});
