import { AsyncLocalStorage } from 'node:async_hooks';
import { Agent } from '@atproto/api';
import {
	buildAtprotoLoopbackClientMetadata,
	JoseKey,
	NodeOAuthClient,
	OAuthCallbackError,
	type AtprotoDid,
	type NodeSavedSession,
	type NodeSavedState,
	type OAuthClientMetadataInput,
	type OAuthSession,
	requestLocalLock
} from '@atproto/oauth-client-node';
import {
	IncludeScope,
	isDidString,
	normalizeAtprotoOauthScopeValue,
	RepoPermission,
	ScopePermissions,
	SpacePermission
} from '@atproto/oauth-scopes';
import { z } from 'zod';
import { SPACE_KINDS, type SpaceKind } from '#lib/capabilities.ts';
import { ATGRP, COLLECTION, PERMISSIONS, SPACE_TYPE } from '#lib/nsid.ts';
import type { Config } from '../config';
import { type Db, nowIso } from '../db';
import type { AccountRow } from '../db/schema';
import type { Logger } from '../logger';
import { permissionSetFor, ROOT_AUTHORITY } from './lexicons';
import { AgentRepoClient, AgentRootClient, type RepoClient } from './repo-client';

const permissions = new IncludeScope(PERMISSIONS);

/**
 * Calendar events are another authority's lexicon, and a permission set can only grant collections under its own
 * NSID authority, so writing them is asked for on its own.
 */
const CALENDAR_EVENTS = 'repo:community.lexicon.calendar.event?action=create&action=update&action=delete';

/** A guest's Going or Interested on a party event, another authority's lexicon too, so asked for the same way. */
const CALENDAR_RSVPS = 'repo:community.lexicon.calendar.rsvp?action=create&action=update&action=delete';

/** Avatars, and the JSON mix reports DJs attach to their mixes as tracklists. */
const BLOBS = 'blob?accept=image/jpeg&accept=image/png&accept=image/webp&accept=application/json';

/** Writing your own profile. */
const PROFILE_WRITES = 'repo:computer.localnetwork.profile?action=create&action=update&action=delete';

/**
 * The records the app writes to an account's public repo for any account, spaces or not: profiles, shows with their
 * calendar events, follows, and RSVPs. A grant without them still counts as one with spaces, so adding them didn't
 * send everyone back through sign-in; the writes that need them ask for a fresh sign-in themselves.
 */
const PUBLIC_RECORDS = [
	PROFILE_WRITES,
	'repo:computer.localnetwork.show?action=create&action=update&action=delete',
	'repo:computer.localnetwork.follow?action=create&action=delete',
	CALENDAR_EVENTS,
	CALENDAR_RSVPS
].join(' ');

/**
 * Scopes added to `full` after accounts had already signed in with it: `dj.set` records and the performer space. The
 * site doesn't write sets yet. Like PUBLIC_RECORDS, a grant without them still counts as one with spaces; the first
 * write that needs one asks for a fresh sign-in, and that grant holds them all. The permission set's are read from it
 * as `rootDid` publishes it, so they're the scopes the PDS expands it to.
 */
const stepUp = (rootDid: string) =>
	permissions
		.toPermissions(permissionSetFor(rootDid))
		.filter((permission) =>
			permission instanceof RepoPermission
				? permission.collection.includes(COLLECTION.djSet)
				: permission instanceof SpacePermission && permission.spaceType === SPACE_TYPE.performer
		)
		.map(String);

/**
 * What Local Network's shared session with a group asks for (ADR 0022): reading the group's meta and members spaces,
 * writing in Local Network's own space under it, and writing the group's public records. A space's `self` authority is
 * the group. The host grants no more than the bot role holds, and keeps a space write only once the space exists. The
 * bot never makes or reconfigures spaces, so there's no `manage=`.
 */
const GROUP = [
	`space:${ATGRP.meta}?skey=self&action=read`,
	`space:${ATGRP.members}?skey=self&action=read`,
	...SPACE_KINDS.map((kind) => `space:${SPACE_TYPE[kind]}?skey=self&collection=*`),
	PROFILE_WRITES,
	...[COLLECTION.show, COLLECTION.epk].map(
		(collection) => `repo:${collection}?action=create&action=update&action=delete`
	),
	CALENDAR_EVENTS
].join(' ');

/**
 * Granular OAuth scopes. Local Network's permission set (lexicons/computer/localnetwork/permissions.json)
 * grants write access to the user's own repos in the audit, moderation, booking, backstage and performer
 * spaces, a personal planner space under the user's own DID, and the records it writes to the user's
 * public repo (their profile, press kits, shows, follows, and edits to their sets). The shared spaces are
 * the root's: each network's root publishes the set with its own DID as their authority, so the PDS
 * expands it to that network's spaces only. Blob uploads, calendar events and RSVPs stay explicit: a
 * permission set can only hold repo, rpc, and space permissions, and only for its own namespace. Nothing
 * grants reading other users' data; the app reads shared spaces with credentials issued to the root
 * authority. The base fallback, for a PDS without spaces, asks for the public records anyone can write
 * (profiles, follows, RSVPs, and shows with their events) and the uploads a profile needs; the root account
 * writes and uploads everything else on the user's behalf. The rest are OPTIONAL_SCOPES, asked for only
 * when someone opts in to what needs them, so they stay out of `full` and never send anyone back
 * through sign-in.
 */
export const SCOPES = {
	full: ['atproto', BLOBS, CALENDAR_EVENTS, CALENDAR_RSVPS, permissions.toString()].join(' '),
	base: `atproto ${PUBLIC_RECORDS} ${BLOBS}`,
	/** For a PDS that refuses even the base scopes' granular permissions. */
	minimal: 'atproto',
	/** Posting a bug report to userinput.app, asked for when someone first sends one. */
	bugReport: 'repo:app.userinput.discussion?action=create',
	/** Changing the pronouns on the account's Bluesky profile, asked for when someone first edits them here. */
	bskyProfile: 'repo:app.bsky.actor.profile?action=update',
	/** Reading the account's email address, asked for when someone turns on email notifications. */
	email: 'account:email',
	/** The same, from a PDS that knows only the scopes from before granular permissions. */
	emailLegacy: 'transition:email',
	/** Local Network's shared session with a group, which its bot member approves. */
	group: `atproto ${GROUP}`
};

/** The scope tiers sign-in falls back through, most first. */
const TIERS = [SCOPES.full, SCOPES.base, SCOPES.minimal];

/**
 * The scopes asked for only once someone opts in to what needs them, each with the forms a PDS may know it by, in
 * the order to try them.
 */
export const OPTIONAL_SCOPES = {
	bugReport: [SCOPES.bugReport],
	bskyProfile: [SCOPES.bskyProfile],
	email: [SCOPES.email, SCOPES.emailLegacy]
} as const;

export type OptionalScope = keyof typeof OPTIONAL_SCOPES;

/** Thrown when an account's PDS refuses every form of an optional scope at the tier the account signed in with. */
export class OptionalScopeUnsupported extends Error {
	constructor(readonly scope: OptionalScope) {
		super(`The PDS refused the ${scope} scope`);
		this.name = 'OptionalScopeUnsupported';
	}
}

/** What `authorize` reads of the account signing in: its last grant, and the tier that grant counted as. */
export type SignedInAccount = Pick<AccountRow, 'did' | 'grantedScope' | 'spacesCapable' | 'publicWrites'>;

/** The group host's answer when it refuses to approve Local Network's sign-in as a group, such as `Forbidden`. */
export class GroupApprovalRefused extends Error {
	constructor(
		readonly error: string,
		message: string
	) {
		super(message);
		this.name = 'GroupApprovalRefused';
	}
}

/** A group's grant that holds no writes in Local Network's space under it, as one approved before the space exists. */
export class GroupSpaceMissing extends Error {
	constructor(readonly group: string) {
		super(`${group}'s grant holds no writes in Local Network's space`);
		this.name = 'GroupSpaceMissing';
	}
}

/** The tier an account's last grant counted as, which the callback recorded. */
function tierOf(account: SignedInAccount): string {
	if (account.spacesCapable === 1) return SCOPES.full;

	return account.publicWrites === 1 ? SCOPES.base : SCOPES.minimal;
}

/**
 * The forms of OPTIONAL_SCOPES a grant holds. None of them is in the permission set, so whose copy of it expands the
 * grant doesn't matter, and the unpinned one stands in for the root's.
 */
export function heldOptionalScopes(granted: string | undefined | null, did: string): string[] {
	return Object.values(OPTIONAL_SCOPES)
		.flat()
		.filter((scope) => grantsAll(granted, scope, did, ROOT_AUTHORITY));
}

/** Every scope the app may ask for. A PDS refuses an authorization for any scope its client metadata doesn't list. */
export const DECLARED_SCOPES = [...new Set(Object.values(SCOPES).flatMap((scope) => scope.split(' ')))].join(' ');

/**
 * Whether `did`'s granted scope includes every scope in `requested`. The PDS grants scopes in
 * normal form, with the permission set (as `rootDid` publishes it) expanded into the scopes it lists
 * and a `self` space authority resolved to the user's DID, minus any it doesn't support or the user
 * declined, so both sides are expanded and normalized that way before comparing.
 */
export function grantsAll(
	granted: string | undefined | null,
	requested: string,
	did: string,
	rootDid: string,
	except: string[] = []
): boolean {
	const permissionSet = permissionSetFor(rootDid);

	const normalize = (scope: string): string[] => {
		if (scope === permissions.toString()) return permissions.toScopes(permissionSet).flatMap(normalize);

		const space = SpacePermission.fromString(scope);

		if (space?.isSelfAuthority && isDidString(did)) return [space.withResolvedAuthority(did).toString()];

		return [normalizeAtprotoOauthScopeValue(scope) ?? scope];
	};

	const scopes = new Set(granted?.split(' ').flatMap(normalize));
	const skipped = new Set(except.flatMap(normalize));

	return requested
		.split(' ')
		.flatMap(normalize)
		.every((scope) => scopes.has(scope) || skipped.has(scope));
}

/**
 * Whether a grant lets the app make the space writes it makes with a user's session, which is what makes an account
 * spaces-capable. The public records and the step-up writes aren't needed for that (see PUBLIC_RECORDS and STEP_UP).
 */
export function grantsSpaces(granted: string | undefined | null, did: string, rootDid: string): boolean {
	return grantsAll(granted, SCOPES.full, did, rootDid, [...PUBLIC_RECORDS.split(' '), ...stepUp(rootDid)]);
}

/** Whether a grant lets the app read the account's email address, in either form (see heldOptionalScopes). */
export function grantsEmail(granted: string | undefined | null, did: string): boolean {
	return OPTIONAL_SCOPES.email.some((scope) => grantsAll(granted, scope, did, ROOT_AUTHORITY));
}

/**
 * Whether a grant lets the app save the account's profile: the profile record, and the avatar it uploads. Grants from
 * before profiles don't, so the editor offers to sign in again before anyone fills it in.
 */
export function grantsProfile(granted: string | undefined | null, did: string, rootDid: string): boolean {
	return grantsAll(granted, `${PROFILE_WRITES} ${BLOBS}`, did, rootDid);
}

/** Whether a grant lets the app write profiles, shows, calendar events, follows and RSVPs to the account's public repo. */
export function grantsPublicRecords(granted: string | undefined | null, did: string, rootDid: string): boolean {
	return grantsAll(granted, PUBLIC_RECORDS, did, rootDid);
}

export function isLoopback(publicUrl: string): boolean {
	const { hostname } = new URL(publicUrl);

	return hostname === '127.0.0.1' || hostname === '[::1]' || hostname === 'localhost';
}

/**
 * The client's signing key, when it signs in as a confidential client. A loopback client can't be one, so it never
 * has a key.
 */
function signingKey(config: Config): JoseKey | undefined {
	return config.oauthKey && !isLoopback(config.publicUrl) ? new JoseKey(config.oauthKey) : undefined;
}

/**
 * With a signing key, the client authenticates its token requests with it (private_key_jwt), and the public half is
 * published at /oauth/jwks.json. A PDS keeps a confidential client's sessions longer than a public one's two weeks.
 */
export function clientMetadata(config: Config, scope: string): OAuthClientMetadataInput {
	const redirectUri = `${config.publicUrl}/oauth/callback` as const;

	if (isLoopback(config.publicUrl)) {
		return buildAtprotoLoopbackClientMetadata({
			redirect_uris: [redirectUri],
			scope
		});
	}

	const auth = config.oauthKey
		? ({
				token_endpoint_auth_method: 'private_key_jwt',
				token_endpoint_auth_signing_alg: 'ES256',
				jwks_uri: `${config.publicUrl}/oauth/jwks.json`
			} as const)
		: ({ token_endpoint_auth_method: 'none' } as const);

	return {
		client_id: `${config.publicUrl}/oauth-client-metadata.json`,
		client_name: 'Local Network',
		client_uri: config.publicUrl,
		tos_uri: `${config.publicUrl}/about`,
		policy_uri: `${config.publicUrl}/privacy`,
		redirect_uris: [redirectUri],
		scope,
		grant_types: ['authorization_code', 'refresh_token'],
		response_types: ['code'],
		...auth,
		application_type: 'web',
		dpop_bound_access_tokens: true
	};
}

/** Stores keys under `prefix`, so two clients' sessions for one DID never meet. */
function sqliteStore<T>(db: Db, table: 'oauthState' | 'oauthSession', prefix = '') {
	return {
		async get(key: string): Promise<T | undefined> {
			const row = await db
				.selectFrom(table)
				.select('value')
				.where('key', '=', prefix + key)
				.executeTakeFirst();

			// SAFETY: `set` below is the only writer of these rows, and it stores `JSON.stringify` of a T (the
			// client's saved state or session, both plain JSON data).
			return row ? (JSON.parse(row.value) as T) : undefined;
		},
		async set(key: string, value: T): Promise<void> {
			const json = JSON.stringify(value);
			await db
				.insertInto(table)
				.values({ key: prefix + key, value: json, updatedAt: nowIso() })
				.onConflict((oc) => oc.column('key').doUpdateSet({ value: json, updatedAt: nowIso() }))
				.execute();
		},
		async del(key: string): Promise<void> {
			await db
				.deleteFrom(table)
				.where('key', '=', prefix + key)
				.execute();
		}
	};
}

/**
 * The service DID of a group host at `url`, which group-host takes from its address by default: `did:web:` and its host,
 * with every colon (a port's, or an IPv6 address's) percent-encoded.
 */
export function hostServiceDid(url: URL): string {
	return `did:web:${url.host.replaceAll(':', '%3A')}`;
}

/** Whether a group's grant writes in Local Network's space of `kind` under it. The host names the group for `self`. */
function writesSpace(granted: string, group: AtprotoDid, kind: SpaceKind): boolean {
	const space = { spaceType: SPACE_TYPE[kind], authority: group, skey: 'self' };

	return new ScopePermissions(granted.split(' ')).allowsSpace(space, { action: 'create', collection: COLLECTION.role });
}

/** What a group host answers approveAuthorization with: where to finish the sign-in, or why it refused. */
const approvalAnswer = z
	.object({ redirectUrl: z.string().optional(), error: z.string().optional(), message: z.string().optional() })
	.catch({});

/** The group Local Network is approving its own sign-in as, and the kind of its space there. */
const approving = new AsyncLocalStorage<{ group: string; kind: SpaceKind }>();

/**
 * Where groups' shared sessions live, apart from people's own. While the bot approves a sign-in as a group, the client
 * sees no other group's session, so a sign-in that comes back as another group can't revoke or replace it, and stores
 * that group's only once it writes in Local Network's space. The client revokes what it got when storing fails.
 */
function groupSessionStore(db: Db) {
	const store = sqliteStore<NodeSavedSession>(db, 'oauthSession', 'group:');

	return {
		async get(key: string): Promise<NodeSavedSession | undefined> {
			const expected = approving.getStore();

			return expected && expected.group !== key ? undefined : store.get(key);
		},
		async set(key: string, value: NodeSavedSession): Promise<void> {
			const expected = approving.getStore();

			if (expected) {
				if (expected.group !== key) throw new Error(`Signed in as ${key}, not ${expected.group}`);

				if (!writesSpace(value.tokenSet.scope, value.tokenSet.sub, expected.kind)) throw new GroupSpaceMissing(key);
			}

			await store.set(key, value);
		},
		async del(key: string): Promise<void> {
			const expected = approving.getStore();

			if (expected && expected.group !== key) throw new Error(`Signed in as ${key}, not ${expected.group}`);
			await store.del(key);
		}
	};
}

/**
 * How long a request from the OAuth client may take, its body included. The client sets no limit on session requests,
 * and the guarded fetch has none of its own. 30 seconds is what the app gives a space read from a PDS
 * (SpaceCredentialManager's `send`), and covers the largest blob a session uploads, a 5 MB press kit photo
 * (EPK_PHOTO_MAX_BYTES).
 */
const REQUEST_TIMEOUT_MS = 30_000;

export class OAuthService {
	readonly client: NodeOAuthClient;
	/**
	 * Groups' shared sessions (ADR 0022), stored apart from people's own under a `group:` prefix, so a member's own sign-in
	 * or sign-out never reaches a group's session, and a group's never signs anyone in.
	 */
	readonly groups: NodeOAuthClient;
	/**
	 * A member's own sign-in as a group, which proves they're in it before Local Network's bot approves the shared
	 * session. Kept apart from both, and signed out as soon as it's used.
	 */
	private readonly members: NodeOAuthClient;
	private readonly states: ReturnType<typeof sqliteStore<NodeSavedState>>;
	readonly scopes = SCOPES;

	constructor(
		private readonly deps: {
			config: Config;
			db: Db;
			logger: Logger;
			/**
			 * A guarded fetch (IdentityResolver's `serviceApiFetch`). Signing in talks to servers a user's DID document
			 * names: their PDS, the authorization server its metadata names, and the PDS again for every session request.
			 */
			fetch: typeof globalThis.fetch;
			/** How long a request may take, for tests (REQUEST_TIMEOUT_MS otherwise). */
			timeoutMs?: number;
		}
	) {
		const key = signingKey(deps.config);

		if (key) deps.logger.info('signing in as a confidential OAuth client', { kid: key.kid });
		else if (!deps.config.dev && !isLoopback(deps.config.publicUrl)) {
			deps.logger.warn(
				'signing in as a public OAuth client, whose sessions end after two weeks: set OAUTH_PRIVATE_KEY'
			);
		}

		const options = {
			// The client hands fetch a Request, whose redirect mode the guarded fetch can't tell from the default and so
			// refuses. Passing the mode along, with `follow` turned into `error`, means no request leaves the guard. Each
			// request also gets a time limit, on top of any signal the client gave it, so a server that never answers
			// can't hold a sign-in or a session request open.
			fetch: (input: RequestInfo | URL, init?: RequestInit) => {
				const request = new Request(input, init);
				const signal = AbortSignal.any([request.signal, AbortSignal.timeout(deps.timeoutMs ?? REQUEST_TIMEOUT_MS)]);
				const redirect = request.redirect === 'follow' ? 'error' : request.redirect;

				return deps.fetch(request, { redirect, signal });
			},
			clientMetadata: clientMetadata(deps.config, DECLARED_SCOPES),
			keyset: key && [key],
			// An http PDS only lives on a private network, which ALLOW_PRIVATE_NETWORK already lets the
			// production build reach (scripts/dev-network.ts --production, for Lighthouse's signed-in pages).
			allowHttp: deps.config.dev || deps.config.allowPrivateNetwork,
			plcDirectoryUrl: deps.config.plcUrl,
			handleResolver: deps.config.handleResolverUrl,
			requestLock: requestLocalLock,
			stateStore: sqliteStore<NodeSavedState>(deps.db, 'oauthState')
		};

		this.client = new NodeOAuthClient({
			...options,
			sessionStore: sqliteStore<NodeSavedSession>(deps.db, 'oauthSession')
		});
		this.groups = new NodeOAuthClient({ ...options, sessionStore: groupSessionStore(deps.db) });
		this.members = new NodeOAuthClient({
			...options,
			sessionStore: sqliteStore<NodeSavedSession>(deps.db, 'oauthSession', 'member-of:')
		});
		this.states = options.stateStore;
	}

	get metadata() {
		return this.client.clientMetadata;
	}

	/** The public half of the signing key, which the metadata's jwks_uri names. Empty for a public client. */
	get jwks() {
		return this.client.jwks;
	}

	/**
	 * Starts an authorization for `identifier`, a handle or DID, or a host's URL with `prompt: 'create'` to make an
	 * account there first. If the user's PDS rejects the spaces scopes (it does not run the spaces alpha yet), falls
	 * back to the base scopes and the root account writes on the user's behalf, then to plain `atproto` for a PDS that
	 * doesn't know granular scopes at all.
	 *
	 * A grant replaces the one before it, so the optional scopes `account` already holds are asked for again, or
	 * approving one would drop another. Asking for `optional` too never falls back below the tier `account` signed in
	 * with: the callback would record the lesser grant and the account would lose its spaces. When the PDS refuses
	 * every form of it there, this throws OptionalScopeUnsupported.
	 */
	async authorize(
		identifier: string,
		state: string,
		options: { account?: SignedInAccount; optional?: OptionalScope; prompt?: 'create' } = {}
	): Promise<URL> {
		const { account, optional, prompt } = options;
		const held = account ? heldOptionalScopes(account.grantedScope, account.did) : [];
		const floor = optional && account ? TIERS.indexOf(tierOf(account)) : TIERS.length - 1;
		const extras = optional ? OPTIONAL_SCOPES[optional] : [''];

		const attempts = TIERS.slice(0, floor + 1).flatMap((tier) =>
			extras.map((extra) => [...new Set([tier, ...held, extra].filter(Boolean).join(' ').split(' '))].join(' '))
		);

		const [first, ...rest] = attempts;
		let scope = first;

		for (;;) {
			try {
				return await this.client.authorize(identifier, { scope, state, prompt });
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				const next = rest.shift();

				if (!/scope/i.test(message)) throw error;

				if (!next) throw optional ? new OptionalScopeUnsupported(optional) : error;
				this.deps.logger.info('PDS rejected scopes; asking for fewer', { identifier, err: error, scope: next });
				scope = next;
			}
		}
	}

	/**
	 * Starts a member's sign-in as `group`, a DID, at the group's host, which signs them in through their own PDS and
	 * approves only someone in the group. It asks for nothing but `atproto`: Local Network keeps none of it.
	 */
	async authorizeMember(group: string, state: string): Promise<URL> {
		return this.members.authorize(group, { scope: 'atproto', state });
	}

	/** The app state an authorization started with, read before finishing it, so the app knows which client finishes it. */
	async startedWith(params: URLSearchParams): Promise<string | undefined> {
		const key = params.get('state');

		return key ? (await this.states.get(key))?.appState : undefined;
	}

	/** Finishes a member's sign-in as a group and signs it out again: which group the host signed them in as. */
	async memberCallback(params: URLSearchParams): Promise<string> {
		const { session } = await this.members.callback(params);
		await session.signOut();

		return session.did;
	}

	/**
	 * Signs Local Network in as `group` through its own bot membership (ADR 0022): starts the sign-in, approves it at the
	 * group's host with the root's service auth, and finishes it, keeping only a session for `group` that writes in
	 * Local Network's space of `kind`. The host's service DID is hostServiceDid's. Throws GroupApprovalRefused when the
	 * host refuses, as it does while the bot isn't a member.
	 */
	async approveAsBot(
		group: string,
		kind: SpaceKind,
		serviceAuth: (aud: string, lxm: string) => Promise<string>
	): Promise<string> {
		const lxm = 'org.atgrp.internal.approveAuthorization';
		const started = await this.groups.authorize(group, { scope: SCOPES.group });
		const aud = hostServiceDid(started);

		const response = await this.deps.fetch(`${started.origin}/xrpc/${lxm}`, {
			method: 'POST',
			headers: { authorization: `Bearer ${await serviceAuth(aud, lxm)}`, 'content-type': 'application/json' },
			body: JSON.stringify({ requestUri: started.searchParams.get('request_uri'), group }),
			redirect: 'error',
			signal: AbortSignal.timeout(this.deps.timeoutMs ?? REQUEST_TIMEOUT_MS)
		});

		const answer = approvalAnswer.parse(await response.json().catch(() => ({})));

		if (!response.ok || !answer.redirectUrl) {
			throw new GroupApprovalRefused(answer.error ?? `HTTP ${response.status}`, answer.message ?? 'no redirect');
		}

		const params = new URL(answer.redirectUrl).searchParams;
		const { session } = await approving.run({ group, kind }, () => this.groups.callback(params));

		return (await session.getTokenInfo(false)).scope;
	}

	/** `group`'s shared session as a client. Throws what restoring throws, as it does once the group ends the session. */
	async groupClient(group: string): Promise<AgentRootClient> {
		return new AgentRootClient(group, new Agent(await this.groups.restore(group)));
	}

	async callback(params: URLSearchParams) {
		const { session, state } = await this.client.callback(params);
		const info = await session.getTokenInfo(false);

		return { session, state, scope: info.scope };
	}

	/**
	 * The app state an authorization was started with, for one that came back with an error such as the user
	 * declining, so the app can send them back where it started. Undefined when the client doesn't know it.
	 */
	async failedState(params: URLSearchParams): Promise<string | undefined> {
		try {
			await this.client.callback(params);
		} catch (error) {
			if (error instanceof OAuthCallbackError) return error.state;
		}

		return undefined;
	}

	async restore(did: string): Promise<OAuthSession | null> {
		try {
			return await this.client.restore(did);
		} catch (error) {
			this.deps.logger.debug('no usable OAuth session', { did, err: error });

			return null;
		}
	}

	async repoClient(did: string): Promise<RepoClient | null> {
		const session = await this.restore(did);

		return session ? new AgentRepoClient(did, new Agent(session)) : null;
	}

	async revoke(did: string): Promise<void> {
		try {
			await this.client.revoke(did);
		} catch (error) {
			this.deps.logger.warn('could not revoke OAuth session', { did, err: error });
		}
	}
}
