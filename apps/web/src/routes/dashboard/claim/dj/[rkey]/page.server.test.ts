import { afterEach, beforeEach, expect, it } from 'vitest';
import type { UnclaimedDjView } from '#lib/server/services/unclaimed-djs.ts';
import { createTestServices } from '#lib/server/testing/core.ts';
import { callRoute, loadRoute } from '#lib/testing/route-event.ts';
import type { Flags } from '#lib/types.ts';
import { actions, load } from './+page.server.ts';
import type { PageServerData } from './$types';

const HOST = 'did:plc:host';

const ADA = 'did:plc:ada';

const SOUNDCLOUD = 'https://soundcloud.com/ada';

let t: Awaited<ReturnType<typeof createTestServices>>;

let dj: UnclaimedDjView;

const on: Partial<Flags> = { spacePages: true };

const route = async (rkey = dj.rkey, flags = on) => ({
	app: t,
	viewer: { ...(await t.viewer(ADA)), handle: 'ada.test' },
	url: `/dashboard/claim/dj/${rkey}`,
	params: { rkey },
	flags
});

const opened = async (rkey?: string, flags?: Partial<Flags>) =>
	loadRoute<PageServerData>(load, await route(rkey, flags));

const claim = async (form: Record<string, string>) => callRoute(actions.claim, { ...(await route()), form });

const prove = async () => callRoute(actions.keytrace, { ...(await route()), form: {} });

beforeEach(async () => {
	t = await createTestServices({ capable: [HOST, ADA] });
	const host = await t.viewer(HOST);
	const party = await t.parties.start(host, { basics: { name: 'Night Shift' }, avatar: 'keep', publish: true });
	({ dj } = await t.unclaimedDjs.add(host, party, { name: 'DJ Ada', links: [SOUNDCLOUD] }));
});

afterEach(async () => {
	await t.audit.idle();
	await t.db.destroy();
});

it('opens the claim form for the DJ, with who is claiming it', async () => {
	expect(await opened()).toEqual({
		dj: {
			uri: dj.uri,
			name: 'DJ Ada',
			links: [{ kind: 'soundcloud', url: SOUNDCLOUD }],
			path: `/dj/${dj.rkey}/dj-ada`
		},
		claimant: { did: ADA, handle: 'ada.test' }
	});
});

it('is a 404 for a DJ that is not there or while spacePages is off, and sends a claimed one on to its profile', async () => {
	await expect(opened('3kgone2222222')).rejects.toMatchObject({ status: 404 });
	await expect(opened(dj.rkey, {})).rejects.toMatchObject({ status: 404 });
	await t.unclaimedDjs.markClaimed(dj.rkey, HOST);
	await expect(opened()).rejects.toMatchObject({ status: 303, location: `/@${HOST}` });
});

it('files the claim for staff as the DJ themself, and opens the request', async () => {
	// Act
	const submitted = claim({
		evidence: 'My SoundCloud bio says localnetwork @ada.test',
		relationship: 'self',
		message: 'Hi'
	});

	// Assert
	await expect(submitted).rejects.toMatchObject({
		status: 303,
		location: expect.stringMatching(/^\/dashboard\/account\/requests\/did:plc:ada\/\w+\?submitted=1$/)
	});
	const [request] = await t.requests.list({ kind: 'claim' });
	expect(request.record).toMatchObject({
		performer: dj.uri,
		claim: { relationship: 'self', evidence: 'My SoundCloud bio says localnetwork @ada.test' },
		message: 'Hi'
	});
});

it('keeps what was typed and says what is wrong', async () => {
	expect(await claim({ relationship: 'self', evidence: '' })).toMatchObject({
		status: 400,
		data: { error: 'Tell the moderators how to verify your claim', values: { relationship: 'self' } }
	});
	expect(await claim({ relationship: 'manager', evidence: 'x' })).toMatchObject({
		status: 400,
		data: { error: 'Choose how you are connected to the DJ' }
	});
});

it('claims the DJ at once with a matching Keytrace proof, and sends them to their profile', async () => {
	// Arrange
	t.keytrace.set(ADA, [SOUNDCLOUD]);

	// Act and assert
	await expect(prove()).rejects.toMatchObject({ status: 303, location: '/@ada.test' });
	expect((await t.unclaimedDjs.byRkey(dj.rkey))?.claimedBy).toBe(ADA);
});

it('says when no Keytrace proof matches, beside the Keytrace button', async () => {
	expect(await prove()).toMatchObject({
		status: 400,
		data: { keytraceError: "None of your Keytrace proofs are for this DJ's links" }
	});
});
