import { afterEach, beforeEach, expect, it } from 'vitest';
import { createTestServices } from '#lib/server/testing/core.ts';
import { loadRoute } from '#lib/testing/route-event.ts';
import type { RequestView } from '#lib/types.ts';
import type { PageServerData } from './$types';
import { load } from './+page.server.ts';

const ADMIN = 'did:plc:admin';

const MOD = 'did:plc:mod';

const DJ = 'did:plc:dj';

const GLOW = 'did:plc:glow';

let t: Awaited<ReturnType<typeof createTestServices>>;

let pending: RequestView;

let rejected: RequestView;

let claim: RequestView;

beforeEach(async () => {
	t = await createTestServices({ admins: [ADMIN], capable: [ADMIN, MOD, DJ, GLOW] });
	const admin = await t.viewer(ADMIN);
	const dj = await t.viewer(DJ);
	await t.staff.grant(admin, MOD, 'moderator');

	await t.profiles.save(dj, { basics: { name: 'Neon Tide' }, performer: {}, avatar: 'keep', swap: null });
	const profile = (await t.profiles.get(DJ))!;
	pending = await t.requests.submit({ actor: dj, kind: 'list', listing: { subject: profile.uri, cid: profile.cid } });

	const evidence = { relationship: 'owner', evidence: 'Our site lists me' };
	const tresor = await t.venues.add(admin, { name: 'Tresor', address: { country: 'DE' } });
	rejected = await t.requests.submit({ actor: dj, kind: 'claim', space: tresor.space, claim: evidence });
	await t.requests.decide({
		actor: await t.viewer(MOD),
		uri: rejected.uri,
		outcome: 'rejected',
		reason: 'Not on the site'
	});

	const berghain = await t.venues.add(admin, { name: 'Berghain', address: { country: 'DE' } });
	claim = await t.requests.submit({ actor: dj, kind: 'claim', space: berghain.space, claim: evidence });
});

afterEach(async () => {
	await t.audit.idle();
	await t.db.destroy();
});

/** The queue as the moderator sees it at `url`. */
const queue = async (url: string) => loadRoute<PageServerData>(load, { app: t, viewer: await t.viewer(MOD), url });

/** The URIs on a page of the queue. */
const uris = (data: Awaited<ReturnType<typeof queue>>) => data.requests.map((request) => request.uri).sort();

it('opens on the pending requests, with counts for every status', async () => {
	const data = await queue('/admin/requests');

	expect(uris(data)).toEqual([pending.uri, claim.uri].sort());
	expect(data.counts).toMatchObject({ pending: 2, rejected: 1 });
	expect(data).toMatchObject({ status: 'pending', kind: '', decided: null });
});

it('shows every status, one status, or one kind', async () => {
	expect(uris(await queue('/admin/requests?status=all'))).toEqual([pending.uri, rejected.uri, claim.uri].sort());
	expect(uris(await queue('/admin/requests?status=rejected'))).toEqual([rejected.uri]);

	const claims = await queue('/admin/requests?kind=claim');
	expect(uris(claims)).toEqual([claim.uri]);
	expect(uris(await queue('/admin/requests?kind=list'))).toEqual([pending.uri]);
	expect(claims.kind).toBe('claim');
});

it("falls back to pending for a status it doesn't know, and to every kind for a kind it doesn't know", async () => {
	const data = await queue('/admin/requests?status=lost&kind=refund');

	expect(uris(data)).toEqual([pending.uri, claim.uri].sort());
	expect(data).toMatchObject({ status: 'pending', kind: '' });
});

it('says what the last decision did', async () => {
	expect((await queue('/admin/requests?decided=rejected')).decided).toBe('Rejected');
	expect((await queue('/admin/requests?decided=exploded')).decided).toBeNull();
});

it('sends someone signed out to sign in', async () => {
	await expect(loadRoute<PageServerData>(load, { app: t, url: '/admin/requests' })).rejects.toMatchObject({
		status: 303
	});
});

it("shows one requester's requests, counted for them alone, inside the status and kind it's on", async () => {
	const admin = await t.viewer(ADMIN);
	const watergate = await t.venues.add(admin, { name: 'Watergate', address: { country: 'DE' } });
	const evidence = { relationship: 'owner', evidence: 'I book the nights' };

	const requester = await t.viewer(GLOW);
	const theirs = await t.requests.submit({ actor: requester, kind: 'claim', space: watergate.space, claim: evidence });

	const glow = await queue(`/admin/requests?requester=${GLOW}`);
	expect(uris(glow)).toEqual([theirs.uri]);
	expect(glow.counts).toMatchObject({ pending: 1, rejected: 0 });
	expect(glow.requester).toMatchObject({ did: GLOW });

	const dj = await queue(`/admin/requests?requester=${encodeURIComponent(DJ)}&status=all&kind=claim`);
	expect(uris(dj)).toEqual([rejected.uri, claim.uri].sort());
	expect(dj.counts).toMatchObject({ pending: 2, rejected: 1 });
});

it("shows every requester's requests for a requester that isn't a DID", async () => {
	for (const requester of ['', 'neon.test', 'did:plc:', 'did:plc:mod extra']) {
		const data = await queue(`/admin/requests?requester=${encodeURIComponent(requester)}`);

		expect(data.requester).toBeNull();
		expect(data.counts.pending).toBe(2);
	}
});
