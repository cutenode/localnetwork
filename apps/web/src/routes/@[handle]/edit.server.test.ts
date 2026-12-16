import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BSKY_PROFILE } from '#lib/nsid.ts';
import { ADDRESS } from '#lib/places.ts';
import type { ResolvedIdentity } from '#lib/server/atproto/identity.ts';
import { SCOPES } from '#lib/server/atproto/oauth.ts';
import { silentLogger } from '#lib/server/logger.ts';
import { RateLimiter } from '#lib/server/rate-limit.ts';
import { DjService } from '#lib/server/services/dj.ts';
import { FakeOAuth } from '#lib/server/testing/fake-oauth.ts';
import { createTestServices, ROOT } from '#lib/server/testing/core.ts';
import { BERLIN, BERLIN_POINT, givePoint } from '#lib/server/testing/performers.ts';
import type { Viewer } from '#lib/types.ts';
import { callRoute, loadRoute } from '#lib/testing/route-event.ts';
import { GET as findDjsStanding } from '../api/find-djs/+server.ts';
import { GET } from '../dashboard/profile/+server.ts';
import type { PageServerData } from './$types';
import { actions, load } from './+page.server.ts';

const ADMIN = 'did:plc:admin';

const DJ = 'did:plc:dj';

/** An account whose PDS session the app doesn't hold, so it can't read their Bluesky profile or write for them. */
const LAPSED = 'did:plc:lapsed';

let t: Awaited<ReturnType<typeof createTestServices>>;

beforeEach(async () => {
	t = await createTestServices({ admins: [ADMIN], capable: [ADMIN, DJ] });
});

afterEach(async () => {
	await t.audit.idle();
	await t.db.destroy();
});

/** Accounts' handles, verified both ways, as the identity resolver reports them. */
const handles = new Map([
	[ADMIN, 'admin.test'],
	[DJ, 'neon.test'],
	[LAPSED, 'lapsed.test']
]);

const identity = {
	resolve: async (did: string): Promise<ResolvedIdentity> => ({
		did,
		handle: handles.get(did) ?? null,
		pds: 'https://pds.test',
		signingKey: 'did:key:z',
		kemKey: null
	}),
	resolveHandle: async (handle: string) => [...handles].find(([, known]) => known === handle)?.[0] ?? null
};

/** The app as the profile pages read it, with the geocoder off. */
const app = (oauth = new FakeOAuth()) => ({
	...t,
	oauth,
	rootDid: ROOT,
	geocoder: { enabled: false },
	sets: t.sets,
	config: { publicUrl: 'https://localnetwork.test' },
	identity,
	dj: new DjService(t.indexedRepo, silentLogger),
	limits: { profileMisses: new RateLimiter(30, 0.05) }
});

/** `did` signed in, with their handle, as a session has it. */
const signedInAs = async (did: string): Promise<Viewer> => ({ ...(await t.viewer(did)), handle: handles.get(did)! });

/** `did`'s profile page at `search`, as `viewer` (`did` by default) opens it. */
const opened = async (did: string, search = '?edit', viewer: string | null = did) =>
	loadRoute<PageServerData>(load, {
		app: app(),
		viewer: viewer ? await signedInAs(viewer) : null,
		params: { handle: handles.get(did)! },
		url: `/@${handles.get(did)}${search}`
	});

/** What the profile's fields start from in edit mode, for `did`. */
const loaded = async (did: string) => (await opened(did)).editor!;

/** Posts the profile page's `action` as DJ. */
const post = async (action: keyof typeof actions, form: Record<string, string | string[]>, oauth?: FakeOAuth) =>
	callRoute(actions[action], {
		app: app(oauth),
		viewer: await signedInAs(DJ),
		params: { handle: 'neon.test' },
		url: `/@neon.test?edit&/${action}`,
		form
	});

/** Records a sign-in for DJ that granted `scope`. */
const signedIn = (scope: string) =>
	t.accounts.recordLogin({
		did: DJ,
		handle: 'neon.test',
		pdsUrl: 'https://pds.test',
		grantedScope: scope,
		spacesCapable: false,
		publicWrites: true
	});

/** DJ's Bluesky profile, as their own repo holds it, with a picture when `avatar` is set. */
async function blueskyProfile(
	did: string,
	fields: { displayName?: string; description?: string; pronouns?: string },
	avatar = false
) {
	const client = t.net.client(did);
	const image = avatar ? await client.uploadBlob(new TextEncoder().encode('portrait'), 'image/png') : undefined;

	await client.putRecord({
		collection: BSKY_PROFILE,
		rkey: 'self',
		record: { $type: BSKY_PROFILE, ...fields, ...(image && { avatar: image }) }
	});

	return image;
}

/** DJ's Bluesky profile as their own repo holds it now. */
const blueskyRecord = async () =>
	// The fake PDS is the truth these tests check writes against.
	// ast-grep-ignore: no-direct-pds-read
	(await t.net.client(DJ).getRecord({ collection: BSKY_PROFILE, rkey: 'self' }))?.value;

/** Saves DJ's profile with the performer section on. */
async function savedProfile() {
	await t.profiles.save(await t.viewer(DJ), {
		basics: { name: 'Neon', bio: 'Rolling techno' },
		performer: { genres: ['techno'] },
		avatar: 'remove',
		swap: null
	});

	return (await t.profiles.get(DJ))!;
}

it('sends the old editor to the profile page in edit mode, and someone signed out to sign in', async () => {
	await expect(
		callRoute(GET, { app: app(), viewer: await signedInAs(DJ), url: '/dashboard/profile' })
	).rejects.toMatchObject({ status: 303, location: '/@neon.test?edit' });
	await expect(callRoute(GET, { app: app(), url: '/dashboard/profile' })).rejects.toMatchObject({
		status: 303,
		location: '/login?next=%2Fdashboard%2Fprofile'
	});
});

it("opens /@me as the viewer's own profile, keeping the query, and sends someone signed out to sign in", async () => {
	const me = async (viewer: string | null) =>
		callRoute(load, {
			app: app(),
			viewer: viewer ? await signedInAs(viewer) : null,
			params: { handle: 'me' },
			url: '/@me?edit'
		});

	await expect(me(DJ)).rejects.toMatchObject({ status: 303, location: '/@neon.test?edit' });
	await expect(me(null)).rejects.toMatchObject({ location: '/login?next=%2F%40me%3Fedit' });
});

it('gives edit mode only to the person the profile is about, staff included, and opens it at ?edit', async () => {
	const profile = await savedProfile();

	expect(await opened(DJ, '')).toMatchObject({
		subject: { kind: 'profile', uri: profile.uri },
		can: ['page.edit'],
		role: 'owner',
		editing: false,
		version: profile.cid,
		editor: null
	});
	expect((await opened(DJ)).editing).toBe(true);

	const visitor = await opened(DJ, '?edit', ADMIN);
	expect(visitor).not.toHaveProperty('role');
	expect(visitor).not.toHaveProperty('editor');
	expect(await opened(DJ, '?edit', null)).not.toHaveProperty('role');
});

it('starts someone without a profile from their Bluesky one, and asks a session from before profiles to sign in again', async () => {
	await blueskyProfile(DJ, { displayName: 'Neon on Bluesky', description: 'Berlin techno' });

	const data = await opened(DJ);

	expect(data).toMatchObject({
		profile: null,
		version: '',
		subject: { uri: `at://${DJ}/computer.localnetwork.profile/self` },
		signedOut: true,
		editor: {
			values: { name: 'Neon on Bluesky', bio: 'Berlin techno' },
			sectionsOn: { performer: false, promoter: false },
			geocoder: false
		},
		findDjs: null
	});
	expect(await data.editor?.sets).toEqual([]);
});

it('opens with an empty form when the app has no Bluesky profile to start from', async () => {
	const editor = await loaded(LAPSED);

	expect(editor.values).toEqual({ name: undefined, bio: undefined });
});

it('fills the form in from a saved profile, with the request to be listed that is waiting', async () => {
	const profile = await savedProfile();
	await t.accounts.recordLogin({
		did: DJ,
		handle: 'neon.test',
		pdsUrl: 'https://pds.test',
		grantedScope: SCOPES.base,
		spacesCapable: false,
		publicWrites: true
	});

	const request = await t.requests.submit({
		actor: await t.viewer(DJ),
		kind: 'list',
		listing: { subject: profile.uri, cid: profile.cid }
	});

	const data = await opened(DJ);

	expect(data).toMatchObject({
		profile: { uri: profile.uri },
		signedOut: false,
		editor: {
			values: { name: 'Neon', bio: 'Rolling techno', genres: 'techno' },
			sectionsOn: { performer: true, promoter: false }
		},
		findDjs: { listedAt: null, request: { rkey: request.rkey, status: 'pending' } }
	});
});

it("shows the pronouns from someone's Bluesky profile, else the ones their profile kept, else none", async () => {
	await t.profiles.save(await t.viewer(DJ), {
		basics: { name: 'Neon', pronouns: 'they/them' },
		avatar: 'remove',
		swap: null
	});
	expect((await loaded(DJ)).pronouns).toBe('they/them');

	await blueskyProfile(DJ, { displayName: 'Neon', pronouns: 'she/her' });
	expect((await loaded(DJ)).pronouns).toBe('she/her');
	expect((await loaded(LAPSED)).pronouns).toBe('');
});

it('lets someone with a Bluesky profile change its pronouns from the form once they allow it', async () => {
	expect((await loaded(DJ)).pronounsEdit).toBeNull();

	await blueskyProfile(DJ, { displayName: 'Neon', pronouns: 'she/her' });
	expect((await loaded(DJ)).pronounsEdit).toBe('allow');

	await signedIn(`${SCOPES.base} ${SCOPES.bskyProfile}`);
	expect(await loaded(DJ)).toMatchObject({ pronounsEdit: 'field', values: { pronouns: 'she/her' } });
});

it('sends the viewer to allow changing their Bluesky pronouns, then back to the editor', async () => {
	const oauth = new FakeOAuth();

	await expect(post('allowPronouns', {}, oauth)).rejects.toMatchObject({
		status: 303,
		location: expect.stringContaining('/oauth/authorize')
	});

	expect(oauth.started).toEqual([
		{
			identifier: DJ,
			state: JSON.stringify({ next: '/@neon.test?edit' }),
			account: undefined,
			optional: 'bskyProfile'
		}
	]);
});

it("says when the account's server won't let apps change pronouns, or can't be reached", async () => {
	const allow = (server: 'refusesOptional' | 'down') => post('allowPronouns', {}, new FakeOAuth(server));

	expect(await allow('refusesOptional')).toMatchObject({
		status: 400,
		data: { error: "Your account's server doesn't let apps change your pronouns." }
	});
	expect(await allow('down')).toMatchObject({ status: 502 });
});

it('saves changed pronouns to the Bluesky profile, keeping the rest of it, and clears them', async () => {
	await blueskyProfile(DJ, { displayName: 'Neon', description: 'Rolling techno', pronouns: 'she/her' });
	await signedIn(`${SCOPES.base} ${SCOPES.bskyProfile}`);

	const save = async (pronouns: string) => {
		const cid = (await t.profiles.get(DJ))?.cid ?? '';

		await expect(post('save', { name: 'Neon', pronouns, cid })).rejects.toMatchObject({
			status: 303,
			location: '/@neon.test'
		});

		return await blueskyRecord();
	};

	expect(await save('they/them')).toMatchObject({
		displayName: 'Neon',
		description: 'Rolling techno',
		pronouns: 'they/them'
	});
	expect((await loaded(DJ)).pronouns).toBe('they/them');

	const cleared = await save('');
	expect(cleared).toMatchObject({ displayName: 'Neon', description: 'Rolling techno' });
	expect(cleared).not.toHaveProperty('pronouns');
	// Their profile here doesn't take them.
	expect((await t.profiles.get(DJ))?.record.basics.pronouns).toBeUndefined();
});

it("keeps the form's values and the Bluesky profile when the pronouns are too long for Bluesky", async () => {
	await blueskyProfile(DJ, { displayName: 'Neon', pronouns: 'she/her' });
	await signedIn(`${SCOPES.base} ${SCOPES.bskyProfile}`);

	const result = await post('save', { name: 'Neon', pronouns: 'x'.repeat(21) });

	expect(result).toMatchObject({ status: 400, data: { error: 'Pronouns can be at most 20 characters' } });
	expect(await blueskyRecord()).toMatchObject({
		pronouns: 'she/her'
	});
});

it('reads where a DJ stands with Find DJs only while they edit, and never for a plain view or a visitor', async () => {
	await savedProfile();
	const listed = await t.djListings.list(await t.viewer(ADMIN), DJ);
	const listings = vi.spyOn(t.djListings, 'get');
	const requests = vi.spyOn(t.requests, 'list');

	/** DJ's page at `search` as `viewer`, and how often its load read a listing and a request to be listed. */
	const reads = async (search: string, viewer: string | null) => {
		listings.mockClear();
		requests.mockClear();
		const data = await opened(DJ, search, viewer);
		const listRequests = requests.mock.calls.filter(([query]) => query?.kind === 'list').length;

		return { data, listings: listings.mock.calls.length, listRequests };
	};

	// Every view reads the listing once, for Send inquiry (loadProfilePage); editing reads Find DJs on top.
	expect(await reads('?edit', DJ)).toMatchObject({
		data: { listable: true, findDjs: { listedAt: listed.createdAt, request: null } },
		listings: 2,
		listRequests: 1
	});
	expect(await reads('', DJ)).toMatchObject({ data: { listable: true, findDjs: null }, listings: 1, listRequests: 0 });

	for (const viewer of [ADMIN, null]) {
		const visit = await reads('', viewer);
		expect(visit).toMatchObject({ listings: 1, listRequests: 0 });
		expect(visit.data).not.toHaveProperty('findDjs');
	}

	const { cid } = (await t.profiles.get(DJ))!;
	await t.profiles.save(await t.viewer(DJ), { basics: { name: 'Neon' }, avatar: 'keep', swap: cid });
	expect(await reads('?edit', DJ)).toMatchObject({ data: { listable: false, findDjs: null }, listRequests: 0 });
});

it("answers the menu's ask for a DJ's own standing with Find DJs, and only for someone signed in", async () => {
	const profile = await savedProfile();

	const request = await t.requests.submit({
		actor: await t.viewer(DJ),
		kind: 'list',
		listing: { subject: profile.uri, cid: profile.cid }
	});

	const response = await callRoute(findDjsStanding, { app: app(), viewer: await signedInAs(DJ), url: '/api/find-djs' });

	expect(response.headers.get('cache-control')).toBe('private, no-store');
	expect(await response.json()).toEqual({
		listedAt: null,
		request: { repoDid: request.repoDid, rkey: request.rkey, status: 'pending' }
	});
	await expect(callRoute(findDjsStanding, { app: app(), url: '/api/find-djs' })).rejects.toMatchObject({ status: 401 });
});

it('says a save that turned promoting on added a part of the dashboard, and only that save', async () => {
	const form = { name: 'Neon', section: 'promoter' };

	await expect(post('save', form)).rejects.toMatchObject({ status: 303, location: '/@neon.test?saved=promoting' });

	const { cid } = (await t.profiles.get(DJ))!;
	await expect(post('save', { ...form, bio: 'Rolling techno', cid })).rejects.toMatchObject({
		status: 303,
		location: '/@neon.test'
	});
});

it('saves a new profile, then changes it from the version the form opened on', async () => {
	const form = { name: 'Neon', bio: 'Rolling techno', section: 'performer', genres: 'techno, house' };

	await expect(post('save', form)).rejects.toMatchObject({ status: 303, location: '/@neon.test' });

	const saved = (await t.profiles.get(DJ))!;
	expect(saved.record).toMatchObject({ basics: { name: 'Neon' }, performer: { genres: ['techno', 'house'] } });

	await expect(post('save', { ...form, name: 'Neon Tide', cid: saved.cid })).rejects.toMatchObject({ status: 303 });

	expect((await t.profiles.get(DJ))?.record.basics.name).toBe('Neon Tide');
});

it("stores no coordinates a save posts, and opens with the city's point once it has one", async () => {
	const posted = { name: 'Neon', city: 'Berlin', country: 'DE', latE6: '52520000', lngE6: '13405000' };
	const cities = { section: 'promoter', bookCity: 'Leipzig', bookRegion: '', bookCountry: 'DE' };

	await expect(post('save', { ...posted, ...cities })).rejects.toMatchObject({ status: 303 });

	const { basics, promoter } = (await t.profiles.get(DJ))!.record;
	expect(basics.location).toEqual(BERLIN);
	expect(promoter).toEqual({ cities: [{ $type: ADDRESS, locality: 'Leipzig', country: 'DE' }] });
	expect((await loaded(DJ)).values).not.toHaveProperty('latE6');

	await givePoint(t, BERLIN);
	expect((await loaded(DJ)).values).toMatchObject({ city: 'Berlin', ...BERLIN_POINT });
});

it('refuses a save over a version saved elsewhere since, with what that version holds', async () => {
	const first = await savedProfile();
	await t.profiles.save(await t.viewer(DJ), {
		basics: { name: 'Neon Tide', bio: 'Rolling techno' },
		avatar: 'keep',
		swap: first.cid
	});
	const latest = (await t.profiles.get(DJ))!;

	const result = await post('save', { name: 'Neon', bio: 'Deep techno', cid: first.cid });

	expect(result).toMatchObject({
		status: 409,
		data: {
			values: { name: 'Neon', bio: 'Deep techno' },
			conflict: { version: latest.cid, values: { name: 'Neon Tide', bio: 'Rolling techno' } }
		}
	});
	expect((await t.profiles.get(DJ))?.record.basics.name).toBe('Neon Tide');
});

it('keeps what was typed and says what to fix when the profile has no name', async () => {
	const result = await post('save', { bio: 'Rolling techno' });

	expect(result).toMatchObject({ status: 400, data: { error: 'Add your name', values: { bio: 'Rolling techno' } } });
	expect(await t.profiles.get(DJ)).toBeNull();
});

it('asks staff to list the profile in Find DJs, and opens the request', async () => {
	const profile = await savedProfile();

	const sent = post('requestListing', { message: 'I play every weekend' });

	await expect(sent).rejects.toMatchObject({ status: 303 });
	const [request] = await t.requests.list({ kind: 'list', requester: DJ });
	await expect(sent).rejects.toMatchObject({
		location: `/dashboard/account/requests/${request.repoDid}/${request.rkey}?submitted=1`
	});
	expect(request?.record).toMatchObject({
		listing: { subject: profile.uri, cid: profile.cid },
		message: 'I play every weekend'
	});
});

it('refuses to ask for a listing before there is a profile to list', async () => {
	const result = await post('requestListing', {});

	expect(result).toMatchObject({ status: 400, data: { error: 'Set up your profile first' } });
	expect(await t.requests.list({ requester: DJ })).toEqual([]);
});

it('creates a profile from the first-run card with the Bluesky picture and bio, then opens it to edit', async () => {
	const avatar = await blueskyProfile(DJ, { displayName: 'Neon on Bluesky', description: 'Berlin techno' }, true);

	await expect(post('create', { name: 'Neon', blueskyAvatar: 'on' })).rejects.toMatchObject({
		status: 303,
		location: '/@neon.test?edit'
	});

	expect((await t.profiles.get(DJ))?.record.basics).toEqual({ name: 'Neon', bio: 'Berlin techno', avatar });
});

it("names a profile from the card after the Bluesky name, and leaves the picture off when it isn't asked for", async () => {
	await blueskyProfile(DJ, { displayName: 'Neon on Bluesky' }, true);

	await expect(post('create', {})).rejects.toMatchObject({ status: 303 });

	expect((await t.profiles.get(DJ))?.record.basics).toEqual({ name: 'Neon on Bluesky' });
});

it('names a profile from the card after the handle, or the DID, without a Bluesky profile', async () => {
	const viewer = await signedInAs(DJ);

	const create = (as: Viewer) =>
		callRoute(actions.create, {
			app: app(),
			viewer: as,
			params: { handle: 'me' },
			url: '/@me?/create',
			form: { blueskyAvatar: 'on' }
		});

	await expect(create(viewer)).rejects.toMatchObject({ status: 303 });
	expect((await t.profiles.get(DJ))?.record.basics).toEqual({ name: 'neon.test' });

	await expect(create(await t.viewer(ADMIN))).rejects.toMatchObject({ status: 303 });
	expect((await t.profiles.get(ADMIN))?.record.basics).toEqual({ name: ADMIN });
});

it('refuses a name from the card that is too long', async () => {
	const result = await post('create', { name: 'N'.repeat(65) });

	expect(result).toMatchObject({ status: 400, data: { error: 'Name can be at most 64 characters' } });
	expect(await t.profiles.get(DJ)).toBeNull();
});
