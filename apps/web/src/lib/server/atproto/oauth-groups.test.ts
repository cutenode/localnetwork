import { ScopePermissions, SpacePermission } from '@atproto/oauth-scopes';
import { describe, expect, it } from 'vitest';
import { ATGRP, CALENDAR_EVENT, COLLECTION, SPACE_TYPE } from '#lib/nsid.ts';
import { loadConfig } from '../config';
import { openDatabase } from '../db';
import { silentLogger } from '../logger';
import { FakeNetwork } from '../testing/fakes';
import { FakeGroupHost } from '../testing/group-host';
import { GroupApprovalRefused, GroupSpaceMissing, hostServiceDid, OAuthService, SCOPES } from './oauth';

// Full-length did:plcs, the only form the OAuth client takes as a token's subject.
const GROUP = 'did:plc:actgroupactgroupactgroup';

const OTHER = 'did:plc:othergroupothergroupothe';

const ROOT = 'did:plc:rootrootrootrootrootroot';

const ADA = 'did:plc:adaadaadaadaadaadaadaaa';

/** What restoring a group's session throws when Local Network holds none. */
const NO_SESSION = 'The session was deleted by another process';

/** The service over a group host that hosts every group, with Local Network's bot admitted to GROUP and OTHER. */
const service = async () => {
	const host = new FakeGroupHost();
	const db = await openDatabase(':memory:');

	const oauth = new OAuthService({
		config: loadConfig({
			ROOT_IDENTIFIER: ROOT,
			ROOT_PASSWORD: 'x',
			PUBLIC_URL: 'http://127.0.0.1:5173',
			HAPPYVIEW_URL: 'http://127.0.0.1:8000'
		}),
		db,
		logger: silentLogger,
		fetch: async (input, init) => {
			const request = new Request(input, init);
			const { origin, pathname } = new URL(request.url);

			if (origin === 'https://plc.directory') {
				return Response.json({
					id: decodeURIComponent(pathname.slice(1)),
					alsoKnownAs: [],
					service: [{ id: '#atproto_pds', type: 'AtprotoPersonalDataServer', serviceEndpoint: host.url }]
				});
			}

			return origin === host.url ? host.fetch(request) : new Response(null, { status: 404 });
		}
	});

	for (const group of [GROUP, OTHER]) await host.setMember(group, ROOT, ['member', 'localnetwork']);
	await host.setMember(GROUP, ADA, ['member', 'admin']);
	const root = new FakeNetwork().client(ROOT);

	/** Has Local Network's bot approve its sign-in as `group`, an act. */
	const approve = (group = GROUP) =>
		oauth.approveAsBot(group, 'performer', (aud, lxm) => root.getServiceAuth(aud, lxm));

	return { oauth, host, approve };
};

/** The messages of `cause` and of what it was caused by or gathers. */
const messages = (cause: unknown): string[] => {
	if (cause instanceof AggregateError) return [cause.message, ...cause.errors.flatMap(messages)];

	return cause instanceof Error ? [cause.message, ...messages(cause.cause)] : [];
};

describe("OAuthService and a group's host", () => {
	it("asks a group's host to read its meta and members, write Local Network's space and post its public records", () => {
		const permissions = new ScopePermissions(
			SCOPES.group
				.split(' ')
				.map((scope) => SpacePermission.fromString(scope)?.withResolvedAuthority(GROUP).toString() ?? scope)
		);

		const space = (spaceType: `${string}.${string}.${string}`, authority: `did:${string}:${string}` = GROUP) =>
			({ spaceType, authority, skey: 'self' }) as const;

		for (const type of [ATGRP.meta, ATGRP.members]) {
			expect(permissions.allowsSpace(space(type), { action: 'read' })).toBe(true);
			expect(permissions.allowsSpace(space(type), { action: 'create', collection: ATGRP.membership })).toBe(false);
		}

		for (const type of [SPACE_TYPE.performer, SPACE_TYPE.party, SPACE_TYPE.venue]) {
			expect(permissions.allowsSpace(space(type), { action: 'create', collection: COLLECTION.role })).toBe(true);
			// The bot never makes or reconfigures spaces (ADR 0022).
			expect(permissions.allowsSpace(space(type), { manage: 'create' })).toBe(false);
			expect(permissions.allowsSpace(space(type, 'did:plc:root'), { action: 'read' })).toBe(false);
		}

		for (const collection of [COLLECTION.profile, COLLECTION.show, COLLECTION.epk, CALENDAR_EVENT])
			expect(permissions.allowsRepo({ collection, action: 'create' })).toBe(true);
		expect(permissions.allowsRepo({ collection: COLLECTION.follow, action: 'create' })).toBe(false);
		expect(permissions.allowsSpace(space(SPACE_TYPE.booking), { action: 'read' })).toBe(false);
	});

	it("names a host by its address's did:web, every colon in it encoded", () => {
		expect(hostServiceDid(new URL('https://groups.test'))).toBe('did:web:groups.test');
		expect(hostServiceDid(new URL('http://localhost:2584'))).toBe('did:web:localhost%3A2584');
		expect(hostServiceDid(new URL('http://[::1]:2583'))).toBe('did:web:[%3A%3A1]%3A2583');
	});

	it("keeps the session its bot approves as the group's, once the grant writes in Local Network's space", async () => {
		const { oauth, host, approve } = await service();

		// Before the space exists the host leaves its writes out, so the grant is no use.
		const early = await approve().catch((cause: unknown) => cause);
		expect(messages(early)).toContain(new GroupSpaceMissing(GROUP).message);
		await expect(oauth.groupClient(GROUP)).rejects.toThrow(NO_SESSION);
		// The client revokes the grant it couldn't keep.
		expect(new Set(host.authorization.revoked)).toEqual(new Set(['refresh-code-2']));

		await host.space(GROUP, SPACE_TYPE.performer);
		const scope = await approve();

		expect(scope).toContain(`space:${SPACE_TYPE.performer}`);
		expect((await oauth.groupClient(GROUP)).did).toBe(GROUP);
		expect([...host.authorization.approvedBy.values()]).toEqual([ROOT, ROOT]);
		expect(await oauth.restore(GROUP)).toBeNull();
	});

	it('is refused while the group has not admitted the bot', async () => {
		const { host, approve } = await service();
		await host.removeMember(GROUP, ROOT);
		await host.space(GROUP, SPACE_TYPE.performer);

		await expect(approve()).rejects.toMatchObject(
			new GroupApprovalRefused('Forbidden', 'you hold no role in this group')
		);
	});

	it('says what a host that answers an approval with no redirect said, or its status when it said nothing', async () => {
		const { host, approve } = await service();
		await host.space(GROUP, SPACE_TYPE.performer);

		host.authorization.answersApproval = () => Response.json({ error: 'Busy', message: 'try later' }, { status: 503 });
		await expect(approve()).rejects.toMatchObject(new GroupApprovalRefused('Busy', 'try later'));

		host.authorization.answersApproval = () => new Response('bad gateway', { status: 502 });
		await expect(approve()).rejects.toMatchObject(new GroupApprovalRefused('HTTP 502', 'no redirect'));
	});

	it("keeps no session a host answers for another group, and leaves that group's own alone", async () => {
		const { oauth, host, approve } = await service();
		await host.space(OTHER, SPACE_TYPE.performer);
		await approve(OTHER);
		const revoked = host.authorization.revoked.length;

		await host.space(GROUP, SPACE_TYPE.performer);
		host.authorization.answersAs = OTHER;

		const forged = await approve().catch((cause: unknown) => cause);

		expect(messages(forged)).toContain(`Signed in as ${OTHER}, not ${GROUP}`);
		expect((await oauth.groupClient(OTHER)).did).toBe(OTHER);
		await expect(oauth.groupClient(GROUP)).rejects.toThrow(NO_SESSION);
		// Only the forged grant was revoked, never OTHER's own.
		expect(new Set(host.authorization.revoked.slice(revoked))).toEqual(new Set(['refresh-code-4']));
	});

	it("signs a member in as the group just to prove they're in it, and keeps nothing of it", async () => {
		const { oauth, host } = await service();
		const state = JSON.stringify({ next: '/dashboard' });

		const started = await oauth.authorizeMember(GROUP, state);
		const requestUri = started.searchParams.get('request_uri') ?? '';
		expect(started.origin).toBe(host.url);

		expect(() => host.authorization.approve('did:plc:stranger', requestUri, GROUP)).toThrow('no role');
		const params = new URL(host.authorization.approve(ADA, requestUri, GROUP).redirectUrl).searchParams;

		expect(await oauth.startedWith(params)).toBe(state);
		expect(await oauth.memberCallback(params)).toBe(GROUP);
		expect(host.authorization.asked).toEqual(['atproto']);
		expect(host.authorization.revoked).toHaveLength(1);
		await expect(oauth.groupClient(GROUP)).rejects.toThrow(NO_SESSION);
		expect(await oauth.restore(GROUP)).toBeNull();
		expect(await oauth.startedWith(new URLSearchParams())).toBeUndefined();
	});
});
