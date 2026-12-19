import { afterEach, beforeEach, expect, it } from 'vitest';
import type { UnclaimedDjView } from '#lib/server/services/unclaimed-djs.ts';
import { createTestServices } from '#lib/server/testing/core.ts';
import { loadRoute } from '#lib/testing/route-event.ts';
import type { Flags } from '#lib/types.ts';
import { load } from './+page.server.ts';
import type { PageServerData } from './$types';

const HOST = 'did:plc:host';

const ADA = 'did:plc:ada';

let t: Awaited<ReturnType<typeof createTestServices>>;

let dj: UnclaimedDjView;

const on: Partial<Flags> = { spacePages: true };

const opened = async (path: string, { did = null, flags = on }: { did?: string | null; flags?: Partial<Flags> } = {}) =>
	loadRoute<PageServerData>(load, {
		app: { ...t, config: { publicUrl: 'https://localnetwork.test' } },
		viewer: did ? await t.viewer(did) : null,
		url: path,
		params: { rkey: path.split(/[/?]/)[2], name: path.split('?')[0].split('/')[3] },
		flags
	});

beforeEach(async () => {
	t = await createTestServices({ capable: [HOST] });
	const host = await t.viewer(HOST);
	const party = await t.parties.start(host, { basics: { name: 'Night Shift' }, avatar: 'keep', publish: true });
	({ dj } = await t.unclaimedDjs.add(host, party, { name: 'DJ Ada', links: ['soundcloud.com/ada'] }));
});

afterEach(async () => {
	await t.audit.idle();
	await t.db.destroy();
});

it('shows a signed-out visitor the DJ and their links, and sends their claim through sign-in', async () => {
	// Act
	const data = await opened(`/dj/${dj.rkey}/dj-ada`);

	// Assert
	expect(data).toMatchObject({
		dj: { name: 'DJ Ada', links: [{ kind: 'soundcloud', url: 'https://soundcloud.com/ada' }] },
		claimHref: `/login?next=${encodeURIComponent(`/dashboard/claim/dj/${dj.rkey}`)}`,
		meta: {
			title: 'DJ Ada',
			noindex: true,
			image: { url: `https://localnetwork.test/og/unclaimed-dj/${dj.rkey}/${dj.cid}.png` }
		}
	});
});

it('gives a signed-in visitor the claim page itself', async () => {
	expect((await opened(`/dj/${dj.rkey}/dj-ada`, { did: ADA })).claimHref).toBe(`/dashboard/claim/dj/${dj.rkey}`);
});

it('sends any other name, or none, on to the current one, keeping the query', async () => {
	await expect(opened(`/dj/${dj.rkey}/old-name?from=lineup`)).rejects.toMatchObject({
		status: 308,
		location: `/dj/${dj.rkey}/dj-ada?from=lineup`
	});
	await expect(opened(`/dj/${dj.rkey}`)).rejects.toMatchObject({ status: 308, location: `/dj/${dj.rkey}/dj-ada` });
});

it("sends a claimed DJ's page on to the profile of the DJ who claimed it", async () => {
	// Arrange
	await t.accounts.recordLogin({
		did: ADA,
		handle: 'ada.test',
		pdsUrl: null,
		grantedScope: 'atproto',
		spacesCapable: true,
		publicWrites: false
	});
	await t.unclaimedDjs.markClaimed(dj.rkey, ADA);

	// Act and assert
	await expect(opened(`/dj/${dj.rkey}/dj-ada`)).rejects.toMatchObject({ status: 308, location: '/@ada.test' });
});

it('is a 404 for a DJ that is not there, and while spacePages is off', async () => {
	await expect(opened('/dj/3kgone2222222/someone')).rejects.toMatchObject({ status: 404 });
	await expect(opened(`/dj/${dj.rkey}/dj-ada`, { flags: {} })).rejects.toMatchObject({ status: 404 });
});
