import { generateKeyPairSync, type JsonWebKey } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { type AddressInfo, createServer as createNetServer, type Socket } from 'node:net';
import { JoseKey, TokenRefreshError } from '@atproto/oauth-client-node';
import { IncludeScope, ScopePermissions, ScopePermissionsTransition, SpacePermission } from '@atproto/oauth-scopes';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ATGRP, CALENDAR_EVENT, CALENDAR_RSVP, COLLECTION, PERMISSIONS, SPACE_TYPE } from '#lib/nsid.ts';
import { loadConfig } from '../config';
import { nowIso, openDatabase } from '../db';
import { silentLogger } from '../logger';
import { collectingGarbage } from '../testing/gc';
import { type Loopback, rebindToLoopback } from '../testing/rebind';
import { writtenLog } from '../testing/written-log';
import { IdentityResolver } from './identity';
import { permissionSetFor } from './lexicons';
import {
	clientMetadata,
	DECLARED_SCOPES,
	grantsAll,
	grantsProfile,
	grantsPublicRecords,
	grantsSpaces,
	heldOptionalScopes,
	isLoopback,
	OAuthService,
	OptionalScopeUnsupported,
	SCOPES,
	type SignedInAccount
} from './oauth';

/** A fetch for services whose client never reaches the network. */
const offline: typeof globalThis.fetch = async (input) => {
	throw new Error(`no network in this test: ${new Request(input).url}`);
};

const config = (publicUrl: string, env: Record<string, string> = {}) =>
	loadConfig({
		ROOT_IDENTIFIER: 'did:plc:root',
		ROOT_PASSWORD: 'x',
		PUBLIC_URL: publicUrl,
		HAPPYVIEW_URL: 'http://127.0.0.1:8000',
		...env
	});

describe('OAuth scopes', () => {
	const { full, base } = SCOPES;
	const user = 'did:plc:user';
	const root = 'did:plc:root';
	const permissionSet = permissionSetFor(root);

	// What the PDS grants for `full`: the permission set expanded, with the planner's `self` authority resolved.
	const granted = [
		...new IncludeScope(PERMISSIONS)
			.toPermissions(permissionSet)
			.map((permission) =>
				permission instanceof SpacePermission ? permission.withResolvedAuthority(user) : permission
			)
			.map(String),
		...full.split(' ').filter((scope) => !scope.startsWith('include:'))
	];

	/** Where requests to see a press kit went before, and where they go now. */
	const KIT_REQUESTS = `space:computer.localnetwork.space.epk?authority=${root}&collection=computer.localnetwork.epk.request&action=read_self&action=create&action=delete`;
	const PERFORMER_REQUESTS = KIT_REQUESTS.replace('space.epk?', 'space.epkRequests?');

	/**
	 * What accounts hold from before the profiles permissions: the grant `full` got from the permission set and scopes as
	 * they were, with the shared spaces pinned to the root, written out as the PDS stores it, so it doesn't change with
	 * them.
	 */
	const beforeProfiles = [
		`space:computer.localnetwork.space.audit?authority=${root}&skey=main&collection=computer.localnetwork.audit.entry&action=read_self&action=create`,
		`space:computer.localnetwork.space.moderation?authority=${root}&skey=main&collection=computer.localnetwork.moderation.request&action=read_self&action=create&action=update&action=delete`,
		`space:computer.localnetwork.space.booking?authority=${root}&collection=computer.localnetwork.booking.inquiry&collection=computer.localnetwork.booking.message&collection=computer.localnetwork.booking.status&action=read_self&action=create&action=update&action=delete`,
		`space:computer.localnetwork.space.planner?authority=${user}&skey=self&collection=computer.localnetwork.planner.save&collection=computer.localnetwork.planner.show&manage=create&manage=update`,
		'repo:computer.localnetwork.epk',
		'repo:computer.localnetwork.show',
		'repo:computer.localnetwork.follow?action=create&action=delete',
		`space:computer.localnetwork.space.epk?authority=${user}&collection=computer.localnetwork.epk.content&collection=computer.localnetwork.epk.grant&manage=create&manage=update&manage=delete`,
		`space:computer.localnetwork.space.backstage?authority=${root}&collection=computer.localnetwork.epk.draft&action=read_self&action=create&action=update&action=delete`,
		KIT_REQUESTS,
		'atproto',
		'blob?accept=image/jpeg&accept=image/png&accept=image/webp&accept=application/json',
		'repo:community.lexicon.calendar.event?action=create&action=update&action=delete'
	];

	it('requests the permission set, keeping explicit only what a set cannot hold', () => {
		expect(full.split(' ').filter((scope) => IncludeScope.fromString(scope)?.nsid === PERMISSIONS)).toHaveLength(1);
		// A permission outside the set's own NSID authority would be dropped silently when the PDS expands it.
		expect(new IncludeScope(PERMISSIONS).toPermissions(permissionSet)).toHaveLength(permissionSet.permissions.length);
	});

	it("allows every space write the app makes with a user's session, and no reads of others' records", () => {
		const permissions = new ScopePermissions(granted);
		const audit = { spaceType: SPACE_TYPE.audit, authority: root, skey: 'main' } as const;
		const moderation = { spaceType: SPACE_TYPE.moderation, authority: root, skey: 'main' } as const;
		const booking = { spaceType: SPACE_TYPE.booking, authority: root, skey: '3mxq3whd6gi2d' } as const;
		const planner = { spaceType: SPACE_TYPE.planner, authority: user, skey: 'self' } as const;

		expect(permissions.allowsSpace(audit, { action: 'create', collection: COLLECTION.auditEntry })).toBe(true);

		for (const action of ['create', 'update', 'delete'] as const) {
			expect(permissions.allowsSpace(moderation, { action, collection: COLLECTION.request })).toBe(true);

			for (const collection of [COLLECTION.bookingInquiry, COLLECTION.bookingMessage, COLLECTION.bookingStatus])
				expect(permissions.allowsSpace(booking, { action, collection })).toBe(true);

			for (const collection of [COLLECTION.plannerSave, COLLECTION.plannerShow])
				expect(permissions.allowsSpace(planner, { action, collection })).toBe(true);
		}

		for (const manage of ['create', 'update'] as const) expect(permissions.allowsSpace(planner, { manage })).toBe(true);

		for (const space of [audit, moderation, booking])
			expect(permissions.allowsSpace(space, { action: 'read' })).toBe(false);
		expect(permissions.allowsSpace({ ...planner, authority: 'did:plc:someoneelse' }, { action: 'read' })).toBe(false);
		expect(
			permissions.allowsSpace(
				{ spaceType: SPACE_TYPE.staff, authority: root, skey: 'main' },
				{ action: 'create', collection: COLLECTION.staffRole }
			)
		).toBe(false);
	});

	it("lets anyone ask for access in a performer's request space, and write no press kit of their own", () => {
		const permissions = new ScopePermissions(granted);
		const own = { spaceType: SPACE_TYPE.epk, authority: user, skey: '3mabc' } as const;
		const theirs = { ...own, authority: root } as const;
		const requests = { spaceType: SPACE_TYPE.epkRequests, authority: root, skey: '3mdj' } as const;

		// Press kits are the root's, so nothing writes one in the user's repo or a press kit space of their own.
		expect(permissions.allowsRepo({ collection: COLLECTION.epk, action: 'create' })).toBe(false);
		expect(permissions.allowsRepo({ collection: COLLECTION.listing, action: 'create' })).toBe(false);
		expect(permissions.allowsSpace(own, { manage: 'create' })).toBe(false);
		expect(permissions.allowsSpace(own, { action: 'create', collection: COLLECTION.epkGrant })).toBe(false);
		expect(permissions.allowsSpace(requests, { action: 'create', collection: COLLECTION.epkRequest })).toBe(true);
		expect(permissions.allowsSpace(requests, { action: 'read' })).toBe(false);
		// Not in a press kit's own space, which everyone granted the press kit reads.
		expect(permissions.allowsSpace(theirs, { action: 'create', collection: COLLECTION.epkRequest })).toBe(false);
		expect(permissions.allowsSpace(theirs, { action: 'delete', collection: COLLECTION.epkRequest })).toBe(false);
		expect(permissions.allowsSpace(theirs, { action: 'create', collection: COLLECTION.epkGrant })).toBe(false);
		expect(permissions.allowsSpace(theirs, { action: 'read' })).toBe(false);
	});

	it("lets users keep their profile, edit their sets and draft in a performer's space", () => {
		const permissions = new ScopePermissions(granted);
		const performer = { spaceType: SPACE_TYPE.performer, authority: root, skey: '3mperf' } as const;

		for (const action of ['create', 'update', 'delete'] as const) {
			expect(permissions.allowsRepo({ collection: COLLECTION.profile, action })).toBe(true);
			expect(permissions.allowsSpace(performer, { action, collection: COLLECTION.epkDraft })).toBe(true);
			// Only staff list a DJ, from the root account.
			expect(permissions.allowsRepo({ collection: COLLECTION.listingProfile, action })).toBe(false);
			// The root keeps a performer's people.
			expect(permissions.allowsSpace(performer, { action, collection: COLLECTION.person })).toBe(false);
		}

		// locallibrary makes and removes sets; the site only edits them.
		expect(permissions.allowsRepo({ collection: COLLECTION.djSet, action: 'update' })).toBe(true);
		expect(permissions.allowsRepo({ collection: COLLECTION.djSet, action: 'create' })).toBe(false);
		expect(permissions.allowsRepo({ collection: COLLECTION.djSet, action: 'delete' })).toBe(false);
		expect(permissions.allowsSpace(performer, { action: 'read_self' })).toBe(true);
		expect(permissions.allowsSpace(performer, { action: 'read' })).toBe(false);
	});

	it('lets users upload avatars and mix tracklists to their own PDS, and nothing else', () => {
		// The PDS checks uploadBlob against the token's scopes like this.
		for (const scope of [full, base]) {
			const permissions = new ScopePermissionsTransition(scope);

			for (const mime of ['image/png', 'image/jpeg', 'image/webp', 'application/json'])
				expect(permissions.allowsBlob({ mime })).toBe(true);
			expect(permissions.allowsBlob({ mime: 'text/html' })).toBe(false);
		}
	});

	it('has a base scope without spaces for fallback, which a full grant covers', () => {
		expect(base.split(' ').some((scope) => scope.startsWith('include:') || scope.startsWith('space'))).toBe(false);
		expect(grantsAll(base, full, user, root)).toBe(false);
		expect(grantsAll(granted.join(' '), base, user, root)).toBe(true);
		expect(grantsAll(full, full, user, root)).toBe(true);
		expect(grantsAll(null, full, user, root)).toBe(false);
		expect(SCOPES.minimal).toBe('atproto');
	});

	it('lets any account keep a profile, follow, RSVP, and announce shows as calendar events, with or without spaces', () => {
		for (const scopes of [granted, base.split(' ')]) {
			const permissions = new ScopePermissions(scopes);

			for (const action of ['create', 'update', 'delete'] as const)
				expect(permissions.allowsRepo({ collection: COLLECTION.profile, action })).toBe(true);

			for (const action of ['create', 'delete'] as const)
				expect(permissions.allowsRepo({ collection: COLLECTION.follow, action })).toBe(true);
			expect(permissions.allowsRepo({ collection: COLLECTION.follow, action: 'update' })).toBe(false);

			for (const collection of [COLLECTION.show, CALENDAR_EVENT, CALENDAR_RSVP])
				for (const action of ['create', 'update', 'delete'] as const)
					expect(permissions.allowsRepo({ collection, action })).toBe(true);
		}
	});

	it('counts a grant from before shows and follows as one with spaces, which lacks only those writes', () => {
		// What the PDS grants from the permission set as it was, or from one it hasn't fetched again yet.
		const publicRecords = (scope: string) => /localnetwork\.(show|follow)|calendar\.(event|rsvp)/.test(scope);
		const before = granted.filter((scope) => !publicRecords(scope)).join(' ');

		expect(grantsSpaces(before, user, root)).toBe(true);
		expect(grantsPublicRecords(before, user, root)).toBe(false);
		expect(grantsSpaces(granted.join(' '), user, root)).toBe(true);
		expect(grantsPublicRecords(granted.join(' '), user, root)).toBe(true);
		expect(grantsSpaces(base, user, root)).toBe(false);
		expect(grantsPublicRecords(base, user, root)).toBe(true);
		expect(grantsSpaces(granted.filter((scope) => !scope.startsWith('blob')).join(' '), user, root)).toBe(false);
	});

	it("grants the shared spaces under this network's root only, as that root publishes the set", () => {
		const permissions = new ScopePermissions(granted);
		const elsewhere = 'did:plc:elsewhere';

		const writes = [
			{ spaceType: SPACE_TYPE.audit, skey: 'main', collection: COLLECTION.auditEntry },
			{ spaceType: SPACE_TYPE.moderation, skey: 'main', collection: COLLECTION.request },
			{ spaceType: SPACE_TYPE.booking, skey: '3mxq3whd6gi2d', collection: COLLECTION.bookingInquiry },
			{ spaceType: SPACE_TYPE.backstage, skey: '3mabc', collection: COLLECTION.epkDraft },
			{ spaceType: SPACE_TYPE.epkRequests, skey: '3mdj', collection: COLLECTION.epkRequest }
		] as const;

		for (const { collection, ...space } of writes) {
			expect(permissions.allowsSpace({ ...space, authority: root }, { action: 'create', collection })).toBe(true);
			expect(permissions.allowsSpace({ ...space, authority: elsewhere }, { action: 'create', collection })).toBe(false);
		}

		// What a PDS grants from another network's set, whose root is someone else, isn't this network's grant.
		const theirs = new IncludeScope(PERMISSIONS).toScopes(permissionSetFor(elsewhere)).join(' ');
		expect(grantsSpaces(`${theirs} ${full}`, user, elsewhere)).toBe(true);
		expect(grantsSpaces(granted.join(' ').replaceAll(root, elsewhere), user, root)).toBe(false);
	});

	it('says which grants can save a profile and its picture, so the editor asks the others to sign in first', () => {
		expect(grantsProfile(granted.join(' '), user, root)).toBe(true);
		expect(grantsProfile(base, user, root)).toBe(true);
		expect(grantsProfile(beforeProfiles.join(' '), user, root)).toBe(false);
		expect(grantsProfile(granted.filter((scope) => !scope.startsWith('blob')).join(' '), user, root)).toBe(false);
		expect(grantsProfile(null, user, root)).toBe(false);
	});

	it('counts a grant from before profiles as one with spaces, so nobody is signed out at deploy', () => {
		// Requests have moved to a performer's own request space since, so the grant held then asks to write them there.
		const held = beforeProfiles.flatMap((scope) => (scope === KIT_REQUESTS ? [PERFORMER_REQUESTS] : [scope]));

		const before = held.join(' ');

		// The app signs a spaces-capable account out when this is false for its stored grant.
		expect(grantsSpaces(before, user, root)).toBe(true);
		expect(grantsSpaces(`${before} account:email?action=read`, user, root)).toBe(true);
		// It lacks the new writes, so the first one that needs them asks for a fresh sign-in, which gets them all.
		expect(grantsAll(before, full, user, root)).toBe(false);
		expect(grantsPublicRecords(before, user, root)).toBe(false);

		// Every space write it had is still needed, drafts in a performer's backstage included, but the press kit writes in
		// the user's own repo and press kit space, which nothing makes now.
		const publicRecords = (scope: string) => /localnetwork\.(show|follow)|calendar\.(event|rsvp)/.test(scope);

		const ownKits = (scope: string) =>
			scope === 'repo:computer.localnetwork.epk' || scope.includes(`epk?authority=${user}`);

		expect(held.filter(ownKits)).toHaveLength(2);

		for (const dropped of held.filter((scope) => !publicRecords(scope) && !ownKits(scope)))
			expect(grantsSpaces(held.filter((scope) => scope !== dropped).join(' '), user, root)).toBe(false);
	});

	it('signs in again an account whose grant asks to write requests into a press kit space, where everyone let in reads them', () => {
		// The app signs a spaces-capable account out when this is false for its stored grant, and the new one gets the
		// performer's request space instead.
		expect(grantsSpaces(beforeProfiles.join(' '), user, root)).toBe(false);
		expect(granted).toContain(PERFORMER_REQUESTS);
		expect(granted).not.toContain(KIT_REQUESTS);
	});

	it('declares every scope it may ask for in its client metadata', () => {
		const declared = DECLARED_SCOPES.split(' ');

		for (const scope of Object.values(SCOPES).flatMap((scopes) => scopes.split(' '))) expect(declared).toContain(scope);
		expect(new Set(declared).size).toBe(declared.length);
	});

	it('keeps a grant from before RSVPs signed in, and has its first RSVP ask for a fresh sign-in', () => {
		const rsvps = (scope: string) => scope.includes(CALENDAR_RSVP);
		const before = granted.filter((scope) => !rsvps(scope)).join(' ');

		expect(granted.filter(rsvps)).toHaveLength(1);
		// Still spaces-capable, so nobody is signed out at deploy.
		expect(grantsSpaces(before, user, root)).toBe(true);
		// The PDS refuses the RSVP write, which writeOwn turns into "Sign in again"; that sign-in asks for `full` again.
		expect(new ScopePermissions(before.split(' ')).allowsRepo({ collection: CALENDAR_RSVP, action: 'create' })).toBe(
			false
		);
		expect(grantsPublicRecords(before, user, root)).toBe(false);
		expect(grantsAll(before, full, user, root)).toBe(false);
	});

	it('compares grants the way the PDS writes them, and spots any scope missing', () => {
		expect(grantsAll(granted.join(' '), full, user, root)).toBe(true);
		expect(grantsAll(granted.join(' '), full, 'did:plc:someoneelse', root)).toBe(false);
		// A scope it can't parse only matches itself, as written.
		expect(grantsAll('atproto x:unknown', 'x:unknown', user, root)).toBe(true);
		expect(grantsAll('atproto', 'x:unknown', user, root)).toBe(false);

		for (const dropped of granted)
			expect(grantsAll(granted.filter((scope) => scope !== dropped).join(' '), full, user, root)).toBe(false);
	});

	it('asks separately to post bug reports to userinput.app, and for nothing more there', () => {
		const permissions = new ScopePermissions(SCOPES.bugReport.split(' '));
		const discussion = 'app.userinput.discussion';

		expect(permissions.allowsRepo({ collection: discussion, action: 'create' })).toBe(true);
		expect(permissions.allowsRepo({ collection: discussion, action: 'update' })).toBe(false);
		expect(permissions.allowsRepo({ collection: 'app.userinput.upvote', action: 'create' })).toBe(false);
		// Asking for it at sign-in would send every older session back to approve it.
		expect(grantsAll(SCOPES.bugReport, full, user, root)).toBe(false);
		expect(grantsAll(granted.join(' '), SCOPES.bugReport, user, root)).toBe(false);
		expect(grantsAll(`${granted.join(' ')} ${SCOPES.bugReport}`, full, user, root)).toBe(true);
	});

	it('asks separately to read the email address, in either form a PDS knows, without touching sign-in', () => {
		expect(DECLARED_SCOPES.split(' ')).toEqual(expect.arrayContaining([SCOPES.email, SCOPES.emailLegacy]));
		// The PDS writes the default action out.
		expect(grantsAll('atproto account:email?action=read', SCOPES.email, user, root)).toBe(true);
		expect(grantsAll(SCOPES.emailLegacy, SCOPES.email, user, root)).toBe(false);
		expect(new ScopePermissionsTransition([SCOPES.emailLegacy]).allowsAccount({ attr: 'email', action: 'read' })).toBe(
			true
		);
		// An older grant without it still signs in, and one with it counts the same.
		expect(grantsSpaces(granted.join(' '), user, root)).toBe(true);
		expect(grantsSpaces(`${granted.join(' ')} ${SCOPES.email}`, user, root)).toBe(true);
		expect(grantsAll(SCOPES.email, full, user, root)).toBe(false);
	});

	it('finds the optional scopes a grant holds, in the form it holds them', () => {
		expect(heldOptionalScopes(granted.join(' '), user)).toEqual([]);
		expect(heldOptionalScopes(null, user)).toEqual([]);
		expect(heldOptionalScopes(`${granted.join(' ')} ${SCOPES.bugReport} account:email?action=read`, user)).toEqual([
			SCOPES.bugReport,
			SCOPES.email
		]);
		expect(heldOptionalScopes(`atproto ${SCOPES.emailLegacy}`, user)).toEqual([SCOPES.emailLegacy]);
	});

	it("asks a group's host to read its meta and members, keep Local Network's space and write its public records", () => {
		const group = 'did:plc:actgroup' as const;

		// The host grants scopes with `self` resolved to the group, whose session this is.
		const permissions = new ScopePermissions(
			SCOPES.group
				.split(' ')
				.map((scope) => SpacePermission.fromString(scope)?.withResolvedAuthority(group).toString() ?? scope)
		);

		const space = (spaceType: `${string}.${string}.${string}`, authority: `did:${string}:${string}` = group) =>
			({ spaceType, authority, skey: 'self' }) as const;

		for (const type of [ATGRP.meta, ATGRP.members]) {
			expect(permissions.allowsSpace(space(type), { action: 'read' })).toBe(true);
			expect(permissions.allowsSpace(space(type), { action: 'create', collection: ATGRP.membership })).toBe(false);
		}

		for (const type of [SPACE_TYPE.performer, SPACE_TYPE.party, SPACE_TYPE.venue]) {
			expect(permissions.allowsSpace(space(type), { action: 'create', collection: COLLECTION.role })).toBe(true);
			expect(permissions.allowsSpace(space(type), { manage: 'create' })).toBe(true);
			expect(permissions.allowsSpace(space(type, 'did:plc:root'), { action: 'read' })).toBe(false);
		}

		for (const collection of [COLLECTION.show, COLLECTION.epk, CALENDAR_EVENT])
			expect(permissions.allowsRepo({ collection, action: 'create' })).toBe(true);
		expect(permissions.allowsRepo({ collection: COLLECTION.follow, action: 'create' })).toBe(false);
		expect(permissions.allowsSpace(space(SPACE_TYPE.booking), { action: 'read' })).toBe(false);
	});

	it('builds loopback metadata for local development and web metadata otherwise', () => {
		expect(isLoopback('http://127.0.0.1:5173')).toBe(true);
		expect(isLoopback('https://localnetwork.computer')).toBe(false);
		const local = clientMetadata(config('http://127.0.0.1:5173'), full);
		expect(local.client_id).toMatch(/^http:\/\/localhost/);
		const web = clientMetadata(config('https://localnetwork.computer'), full);
		expect(web).toMatchObject({
			client_id: 'https://localnetwork.computer/oauth-client-metadata.json',
			redirect_uris: ['https://localnetwork.computer/oauth/callback'],
			dpop_bound_access_tokens: true
		});
	});
});

describe('OAuthService', () => {
	/** Signing in at an http PDS from a production build with ALLOW_PRIVATE_NETWORK as given. */
	const signInAtHttpPds = async (allowPrivateNetwork: string) => {
		const production = loadConfig({
			NODE_ENV: 'production',
			ALLOW_PRIVATE_NETWORK: allowPrivateNetwork,
			ROOT_IDENTIFIER: 'did:plc:root',
			ROOT_PASSWORD: 'x',
			PUBLIC_URL: 'https://localnetwork.test',
			HAPPYVIEW_URL: 'http://127.0.0.1:8000'
		});

		// The guarded fetch the app gives it, for the same network.
		const identity = new IdentityResolver({
			plcUrl: production.plcUrl,
			allowPrivateNetwork: production.allowPrivateNetwork,
			logger: silentLogger
		});

		const oauth = new OAuthService({
			config: production,
			db: await openDatabase(':memory:'),
			logger: silentLogger,
			fetch: identity.serviceFetch
		});

		// Port 9 is one fetch refuses to connect to, so nothing leaves the machine either way.
		return oauth.client.authorize('http://127.0.0.1:9/');
	};

	it('signs in at an http PDS in a production build only on a private network it may reach', async () => {
		const refusedHttp = expect.stringMatching(/Unsecure resource metadata URL \(http:\)/);

		await expect(signInAtHttpPds('false')).rejects.toMatchObject({ cause: { message: refusedHttp } });
		await expect(signInAtHttpPds('true')).rejects.toMatchObject({
			cause: { message: expect.not.stringMatching(/Unsecure/) }
		});
	});
});

describe('OAuthService.authorize', () => {
	const user = 'did:plc:user';
	const page = new URL('https://pds.test/oauth/authorize');

	const account = (overrides: Partial<SignedInAccount> = {}): SignedInAccount => ({
		did: user,
		grantedScope: SCOPES.full,
		spacesCapable: 1,
		publicWrites: 1,
		...overrides
	});

	/**
	 * The OAuth service over a PDS that answers with `error` (a refused scope, by default) for every scope `refused`
	 * matches, recording each scope asked for.
	 */
	const service = async (
		refused: (scope: string) => boolean,
		error: Error | string = new Error('invalid_scope: unsupported scope')
	) => {
		const oauth = new OAuthService({
			config: config('http://127.0.0.1:5173'),
			db: await openDatabase(':memory:'),
			logger: silentLogger,
			fetch: offline
		});

		const asked: string[] = [];

		vi.spyOn(oauth.client, 'authorize').mockImplementation(async (_identifier, options) => {
			const scope = options?.scope ?? '';
			asked.push(scope);

			if (refused(scope)) throw error;

			return page;
		});

		return { oauth, asked };
	};

	it("signs a member in as a group with the group's scopes, through the groups' own client", async () => {
		const { oauth, asked } = await service(() => false);
		const started = vi.spyOn(oauth.groups, 'authorize').mockResolvedValue(page);

		expect(await oauth.authorizeGroup('did:plc:actgroup', '{}')).toBe(page);
		expect(started).toHaveBeenCalledWith('did:plc:actgroup', { scope: SCOPES.group, state: '{}' });
		expect(asked).toEqual([]);
	});

	it('falls back through the tiers on a first sign-in, and gives up on anything but a scope error', async () => {
		const { oauth, asked } = await service((scope) => scope.includes('include:'));

		expect(await oauth.authorize('alice.test', '{}')).toBe(page);
		expect(asked).toEqual([SCOPES.full, SCOPES.base]);

		const down = await service(() => true, new Error('fetch failed'));
		await expect(down.oauth.authorize('alice.test', '{}')).rejects.toThrow('fetch failed');
		expect(down.asked).toHaveLength(1);
	});

	it('throws the last scope error once even plain atproto is refused, whatever the PDS threw', async () => {
		const { oauth, asked } = await service(() => true, 'invalid_scope');

		await expect(oauth.authorize('alice.test', '{}')).rejects.toBe('invalid_scope');
		expect(asked).toEqual([SCOPES.full, SCOPES.base, SCOPES.minimal]);
	});

	it('asks again for the optional scopes an account holds, so signing in keeps them', async () => {
		const { oauth, asked } = await service((scope) => scope.includes('include:'));
		const holding = account({ grantedScope: `${SCOPES.base} ${SCOPES.bugReport} account:email?action=read` });

		await oauth.authorize('alice.test', '{}', { account: holding });
		expect(asked).toEqual([
			`${SCOPES.full} ${SCOPES.bugReport} ${SCOPES.email}`,
			`${SCOPES.base} ${SCOPES.bugReport} ${SCOPES.email}`
		]);
	});

	it('never lowers an account with spaces to get an optional scope, trying each form of it instead', async () => {
		const { oauth, asked } = await service((scope) => scope.includes('email'));

		await expect(
			oauth.authorize(user, '{}', {
				account: account({ grantedScope: `${SCOPES.full} ${SCOPES.bugReport}` }),
				optional: 'email'
			})
		).rejects.toThrow(OptionalScopeUnsupported);
		expect(asked).toEqual([
			`${SCOPES.full} ${SCOPES.bugReport} ${SCOPES.email}`,
			`${SCOPES.full} ${SCOPES.bugReport} ${SCOPES.emailLegacy}`
		]);
	});

	it('lets an account without spaces try for them while opting in, but no lower than its own tier', async () => {
		const base = account({ grantedScope: SCOPES.base, spacesCapable: 0 });
		const { oauth, asked } = await service((scope) => scope.includes('include:'));

		await oauth.authorize(user, '{}', { account: base, optional: 'bugReport' });
		expect(asked).toEqual([`${SCOPES.full} ${SCOPES.bugReport}`, `${SCOPES.base} ${SCOPES.bugReport}`]);

		const refusing = await service((scope) => scope.includes('userinput'));
		await expect(refusing.oauth.authorize(user, '{}', { account: base, optional: 'bugReport' })).rejects.toThrow(
			OptionalScopeUnsupported
		);
		expect(refusing.asked).toHaveLength(2);

		// Before the app asked for public records, nothing says whether the base scopes were granted.
		const unknown = await service(() => true);
		await expect(
			unknown.oauth.authorize(user, '{}', {
				account: account({ grantedScope: 'atproto', spacesCapable: 0, publicWrites: null }),
				optional: 'bugReport'
			})
		).rejects.toThrow(OptionalScopeUnsupported);
		expect(unknown.asked).toHaveLength(3);
	});
});

describe('OAuthService sign-in, given servers a DID document names', () => {
	const PDS = 'pds.rebind.localnetwork.computer';
	const ISSUER = 'auth.rebind.localnetwork.computer';
	const did = 'did:plc:visitor';
	let loopback: Loopback;

	beforeEach(async () => {
		loopback = await rebindToLoopback([PDS, ISSUER]);

		return async () => {
			vi.unstubAllGlobals();
			vi.restoreAllMocks();
			await loopback.close();
		};
	});

	/**
	 * Signs `did` in as /login does, with the app's guarded fetch, a DID document whose PDS is `pds`, and private
	 * addresses allowed or not.
	 */
	const signIn = async (pds: string, allowPrivateNetwork = false, timeoutMs?: number) => {
		const identity = new IdentityResolver({
			plcUrl: 'https://plc.directory',
			allowPrivateNetwork,
			logger: silentLogger
		});

		const oauth = new OAuthService({
			config: config('https://localnetwork.computer'),
			db: await openDatabase(':memory:'),
			logger: silentLogger,
			fetch: identity.serviceFetch,
			timeoutMs
		});

		vi.spyOn(oauth.client.identityResolver, 'resolve').mockResolvedValue({
			did,
			handle: 'visitor.localnetwork.computer',
			didDoc: { id: did, service: [{ id: '#atproto_pds', type: 'AtprotoPersonalDataServer', serviceEndpoint: pds }] }
		});

		// What came of it: the authorization page, or the innermost cause of the error (for a request fetch refused, why).
		return oauth.authorize(did, '{}').then(
			(page) => page.href,
			(error: Error) => {
				let cause = error;

				while (cause.cause instanceof Error) cause = cause.cause;

				return cause.message;
			}
		);
	};

	it('gives up on a PDS that takes the connection and never answers, once the time limit is up', async () => {
		// Connections it takes, which it holds open without a word.
		const held: Socket[] = [];
		const server = createNetServer((socket) => void held.push(socket));

		await once(server.listen(0, '127.0.0.1'), 'listening');
		// SAFETY: a server listening on a TCP port reports an AddressInfo.
		const { port } = server.address() as AddressInfo;

		try {
			const started = performance.now();

			// Collection runs while it waits, as it does in a busy process, so the limit has to survive it.
			const outcome = await collectingGarbage(signIn(`http://127.0.0.1:${port}`, true, 200));

			expect(outcome).toBe('The operation was aborted due to timeout');
			expect(performance.now() - started).toBeLessThan(2_000);
			expect(held).toHaveLength(1);
		} finally {
			for (const socket of held) socket.destroy();
			await new Promise((resolve) => server.close(resolve));
		}
	});

	it('refuses a PDS whose name points at loopback when it connects, and never reaches it', async () => {
		expect(await signIn(`https://${PDS}:${loopback.port}`)).toBe('Hostname resolved to non-unicast address');
		expect(loopback.connections()).toBe(0);
	});

	it("refuses an authorization server, named in the PDS's metadata, whose name points at loopback", async () => {
		const real = globalThis.fetch;
		const pds = 'https://pds.localnetwork.computer';

		// The PDS answers from a public address; everything else goes out to the network.
		vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
			const request = new Request(input, init);

			if (!request.url.startsWith(`${pds}/`)) return real(input, init);

			return Response.json({ resource: pds, authorization_servers: [`https://${ISSUER}:${loopback.port}`] });
		});

		expect(await signIn(pds)).toBe('Hostname resolved to non-unicast address');
		expect(loopback.connections()).toBe(0);
	});

	it('follows no redirect from the authorization server, even where private addresses are allowed', async () => {
		let inside = 0;
		let origin = '';

		// A PDS that is its own authorization server, and sends its pushed authorization requests somewhere else.
		const server = createServer((request, response) => {
			if (request.url === '/.well-known/oauth-protected-resource') {
				response.setHeader('content-type', 'application/json');
				response.end(JSON.stringify({ resource: origin, authorization_servers: [origin] }));
			} else if (request.url === '/.well-known/oauth-authorization-server') {
				response.setHeader('content-type', 'application/json');

				response.end(
					JSON.stringify({
						issuer: origin,
						authorization_endpoint: `${origin}/authorize`,
						token_endpoint: `${origin}/token`,
						pushed_authorization_request_endpoint: `${origin}/par`,
						require_pushed_authorization_requests: true,
						response_types_supported: ['code'],
						code_challenge_methods_supported: ['S256'],
						token_endpoint_auth_methods_supported: ['none', 'private_key_jwt'],
						token_endpoint_auth_signing_alg_values_supported: ['ES256'],
						dpop_signing_alg_values_supported: ['ES256'],
						client_id_metadata_document_supported: true
					})
				);
			} else if (request.url === '/par') {
				response.writeHead(307, { location: '/inside' }).end();
			} else {
				inside++;
				response.writeHead(201, { 'content-type': 'application/json' });
				response.end(JSON.stringify({ request_uri: 'urn:ietf:params:oauth:request_uri:x', expires_in: 60 }));
			}
		});

		await once(server.listen(0, '127.0.0.1'), 'listening');
		// SAFETY: a server listening on a TCP port reports an AddressInfo.
		origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

		try {
			expect(await signIn(origin, true)).toBe('unexpected redirect');
			expect(inside).toBe(0);
		} finally {
			await new Promise((resolve) => server.close(resolve));
		}
	});
});

describe('OAuthService sessions', () => {
	// A full-length did:plc, the only form the OAuth client takes as a token's subject.
	const did = 'did:plc:ewvi7nxzyoun6zhxrhs64oiz';
	const pds = 'https://pds.test';
	const issuer = 'https://auth.test';
	const appState = JSON.stringify({ next: '/settings' });
	const newDpopJwk = () => generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ format: 'jwk' });

	/**
	 * The service over a PDS and its authorization server, both answering in memory, with an authorization for `did`
	 * started under the state `started` and the DPoP key `dpopJwk`, as authorize leaves it in the store. Collects the
	 * tokens it revokes.
	 */
	const service = async (dpopJwk: JsonWebKey = newDpopJwk()) => {
		const db = await openDatabase(':memory:');
		const revoked: string[] = [];

		const oauth = new OAuthService({
			config: config('http://127.0.0.1:5173'),
			db,
			logger: silentLogger,
			fetch: async (input, init) => {
				const request = new Request(input, init);
				const { origin, pathname } = new URL(request.url);

				switch (`${origin}${decodeURIComponent(pathname)}`) {
					case `https://plc.directory/${did}`:
						return Response.json({
							id: did,
							alsoKnownAs: [],
							service: [{ id: '#atproto_pds', type: 'AtprotoPersonalDataServer', serviceEndpoint: pds }]
						});
					case `${pds}/.well-known/oauth-protected-resource`:
						return Response.json({ resource: pds, authorization_servers: [issuer] });
					case `${issuer}/.well-known/oauth-authorization-server`:
						return Response.json({
							issuer,
							authorization_endpoint: `${issuer}/authorize`,
							token_endpoint: `${issuer}/token`,
							revocation_endpoint: `${issuer}/revoke`,
							pushed_authorization_request_endpoint: `${issuer}/par`,
							require_pushed_authorization_requests: true,
							response_types_supported: ['code'],
							code_challenge_methods_supported: ['S256'],
							token_endpoint_auth_methods_supported: ['none'],
							dpop_signing_alg_values_supported: ['ES256'],
							client_id_metadata_document_supported: true
						});
					case `${issuer}/token`:
						return Response.json({
							access_token: 'access',
							refresh_token: 'refresh',
							token_type: 'DPoP',
							scope: SCOPES.full,
							sub: did,
							expires_in: 3600
						});
					case `${issuer}/revoke`:
						revoked.push(new URLSearchParams(await request.text()).get('token') ?? '');

						return Response.json({});
					default:
						return new Response(null, { status: 404 });
				}
			}
		});

		const started = { iss: issuer, dpopJwk, verifier: 'v'.repeat(43), appState, authMethod: { method: 'none' } };
		await db
			.insertInto('oauthState')
			.values({ key: 'started', value: JSON.stringify(started), updatedAt: nowIso() })
			.execute();

		return { oauth, revoked };
	};

	const declined = new URLSearchParams({ state: 'started', iss: issuer, error: 'access_denied' });

	/** A replacement check that lets the session be stored. */
	const allowed = async () => {};

	it('finishes a sign-in into a session it restores, writes with, and revokes', async () => {
		const { oauth, revoked } = await service();

		expect(await oauth.callback(new URLSearchParams({ state: 'started', iss: issuer, code: 'code' }))).toMatchObject({
			session: { did },
			state: appState,
			scope: SCOPES.full
		});
		expect(await oauth.restore(did)).toMatchObject({ did });
		expect((await oauth.repoClient(did))?.did).toBe(did);

		await oauth.revoke(did);
		expect(revoked).toEqual(['access']);
		expect(await oauth.restore(did)).toBeNull();
		expect(await oauth.repoClient(did)).toBeNull();
	});

	it("keeps a group's session apart from people's own, so signing in or out as a person never reaches it", async () => {
		const { oauth, revoked } = await service();
		const params = new URLSearchParams({ state: 'started', iss: issuer, code: 'code' });

		expect(await oauth.startedWith(params)).toBe(appState);
		expect(await oauth.groupCallback(params, did, allowed)).toEqual({ did, state: appState, scope: SCOPES.full });
		expect(await oauth.restore(did)).toBeNull();
		await oauth.revoke(did);

		expect(revoked).toEqual([]);
		expect((await oauth.groupClient(did)).did).toBe(did);
	});

	it('stores no session from a sign-in as a group that came back as another account, and revokes it', async () => {
		const { oauth, revoked } = await service();
		const params = new URLSearchParams({ state: 'started', iss: issuer, code: 'code' });

		await expect(oauth.groupCallback(params, 'did:plc:ewvi7nxzyoun6zhxrhs64oia', allowed)).rejects.toThrow(
			`Failed to store session for ${did}`
		);
		await expect(oauth.groupClient(did)).rejects.toThrow(TokenRefreshError);
		expect(revoked).toContain('refresh');
	});

	it("stores no group session the check refuses right before it's written, and revokes it", async () => {
		const { oauth, revoked } = await service();
		const params = new URLSearchParams({ state: 'started', iss: issuer, code: 'code' });

		const refused = oauth.groupCallback(params, did, async () => {
			throw new Error('they no longer manage its people');
		});

		await expect(refused).rejects.toThrow(`Failed to store session for ${did}`);
		await expect(oauth.groupClient(did)).rejects.toThrow(TokenRefreshError);
		expect(revoked).toContain('refresh');
	});

	it('signs out without throwing when revoking fails, as it does for a DID the client refuses', async () => {
		const { oauth } = await service();

		await expect(oauth.revoke('did:plc:short')).resolves.toBeUndefined();
	});

	it('sends a declined sign-in back where it started, once, and knows nothing of a state it never stored', async () => {
		const { oauth } = await service();

		expect(await oauth.failedState(declined)).toBe(appState);
		expect(await oauth.failedState(declined)).toBeUndefined();
	});

	it('knows no state for an authorization whose stored key is unreadable', async () => {
		const { oauth } = await service({ kty: 'EC' });

		expect(await oauth.failedState(declined)).toBeUndefined();
	});

	it('publishes the client metadata it was built with', async () => {
		const { oauth } = await service();

		expect(oauth.metadata).toMatchObject({ redirect_uris: ['http://127.0.0.1:5173/oauth/callback'] });
	});
});

describe('OAuthService as a confidential client', () => {
	const web = 'https://localnetwork.computer';
	const did = 'did:plc:ewvi7nxzyoun6zhxrhs64oiz';
	const pds = 'https://pds.test';
	const issuer = 'https://auth.test';

	/** A signing key made for the test, and the variable that hands it to the app. */
	const signingKey = async () => {
		const key = await JoseKey.generate(['ES256'], 'web-test');

		return { key, env: { OAUTH_PRIVATE_KEY: JSON.stringify(key.privateJwk) } };
	};

	/**
	 * The service over a PDS whose authorization server takes either kind of client, collecting the pushed authorization
	 * requests it gets.
	 */
	const service = async (env: Record<string, string>) => {
		const pushed: URLSearchParams[] = [];

		const oauth = new OAuthService({
			config: config(web, env),
			db: await openDatabase(':memory:'),
			logger: silentLogger,
			fetch: async (input, init) => {
				const request = new Request(input, init);
				const { origin, pathname } = new URL(request.url);

				switch (`${origin}${decodeURIComponent(pathname)}`) {
					case `https://plc.directory/${did}`:
						return Response.json({
							id: did,
							alsoKnownAs: [],
							service: [{ id: '#atproto_pds', type: 'AtprotoPersonalDataServer', serviceEndpoint: pds }]
						});
					case `${pds}/.well-known/oauth-protected-resource`:
						return Response.json({ resource: pds, authorization_servers: [issuer] });
					case `${issuer}/.well-known/oauth-authorization-server`:
						return Response.json({
							issuer,
							authorization_endpoint: `${issuer}/authorize`,
							token_endpoint: `${issuer}/token`,
							pushed_authorization_request_endpoint: `${issuer}/par`,
							require_pushed_authorization_requests: true,
							response_types_supported: ['code'],
							code_challenge_methods_supported: ['S256'],
							token_endpoint_auth_methods_supported: ['none', 'private_key_jwt'],
							token_endpoint_auth_signing_alg_values_supported: ['ES256'],
							dpop_signing_alg_values_supported: ['ES256'],
							client_id_metadata_document_supported: true
						});
					case `${issuer}/par`:
						pushed.push(new URLSearchParams(await request.text()));

						return Response.json(
							{ request_uri: 'urn:ietf:params:oauth:request_uri:x', expires_in: 60 },
							{ status: 201 }
						);
					default:
						return new Response(null, { status: 404 });
				}
			}
		});

		return { oauth, pushed };
	};

	it('names its key in its metadata with a key, and stays a public client without one', async () => {
		const { env } = await signingKey();

		expect(clientMetadata(config(web, env), SCOPES.full)).toMatchObject({
			token_endpoint_auth_method: 'private_key_jwt',
			token_endpoint_auth_signing_alg: 'ES256',
			jwks_uri: 'https://localnetwork.computer/oauth/jwks.json'
		});

		const unsigned = clientMetadata(config(web), SCOPES.full);
		expect(unsigned.token_endpoint_auth_method).toBe('none');
		expect(unsigned).not.toHaveProperty('jwks_uri');
	});

	it('publishes only the public half of its key', async () => {
		const { key, env } = await signingKey();
		const { oauth } = await service(env);

		// As the route sends it: the key object holds d as undefined, which JSON leaves out.
		const sent = JSON.parse(JSON.stringify(oauth.jwks));

		expect(sent.keys).toHaveLength(1);
		expect(sent.keys[0]).toEqual(JSON.parse(JSON.stringify(key.publicJwk)));
		expect(sent.keys[0]).toMatchObject({ kid: 'web-test', crv: 'P-256' });
		expect(sent.keys[0]).not.toHaveProperty('d');
	});

	it('signs its pushed authorization requests with its key, which the published half verifies', async () => {
		const { env } = await signingKey();
		const { oauth, pushed } = await service(env);

		await oauth.authorize(did, '{}');

		const [request] = pushed;
		expect(request?.get('client_assertion_type')).toBe('urn:ietf:params:oauth:client-assertion-type:jwt-bearer');

		const [published] = oauth.jwks.keys;

		const { payload } = await (
			await JoseKey.fromJWK({ ...published })
		).verifyJwt(
			// SAFETY: checked just above to be a JWT bearer assertion, which the client sends as a compact JWT.
			request?.get('client_assertion') as `${string}.${string}.${string}`,
			{ audience: issuer }
		);

		expect(payload).toMatchObject({ iss: oauth.metadata.client_id, sub: oauth.metadata.client_id });
	});

	it('sends no assertion as a public client', async () => {
		const { oauth, pushed } = await service({});

		await oauth.authorize(did, '{}');

		expect(pushed[0]?.has('client_assertion')).toBe(false);
		expect(pushed[0]?.get('client_id')).toBe(oauth.metadata.client_id);
		expect(oauth.jwks).toEqual({ keys: [] });
	});

	it("stays a public client on a loopback address, where a key can't be used", async () => {
		const { env } = await signingKey();

		const oauth = new OAuthService({
			config: config('http://127.0.0.1:5173', env),
			db: await openDatabase(':memory:'),
			logger: silentLogger,
			fetch: offline
		});

		expect(oauth.metadata.token_endpoint_auth_method).toBe('none');
		expect(oauth.jwks).toEqual({ keys: [] });
	});

	it('notes which kind of client it is, and warns when production runs without a key', async () => {
		const { env } = await signingKey();
		const { logger, notes } = writtenLog('info');
		const production = { NODE_ENV: 'production' };

		const build = async (publicUrl: string, extra: Record<string, string>) =>
			new OAuthService({
				config: config(publicUrl, extra),
				db: await openDatabase(':memory:'),
				logger,
				fetch: offline
			});

		await build(web, { ...production, ...env });
		await build(web, production);
		await build(web, {});

		expect(notes().map(({ level, message, kid }) => [level, message, kid])).toEqual([
			['info', 'signing in as a confidential OAuth client', 'web-test'],
			[
				'warn',
				'signing in as a public OAuth client, whose sessions end after two weeks: set OAUTH_PRIVATE_KEY',
				undefined
			]
		]);
	});
});
