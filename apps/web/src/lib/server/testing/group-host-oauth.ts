import { SpacePermission } from '@atproto/oauth-scopes';
import { z } from 'zod';
import { serviceDidFor } from '../config';

/** What the authorization server reads of the host it runs on. */
export interface GroupDirectory {
	readonly url: string;
	/** The roles `member` holds in `group`, none for someone who isn't in it. */
	rolesOf(group: string, member: string): string[];
	/** Whether `group` has a space of `type` at the key `self`. */
	hasSpace(group: string, type: string): boolean;
}

type Pending = { redirectUri: string; state: string; scope: string; group: string | null };

const approval = z.object({ requestUri: z.string(), group: z.string() });

/** The payload of a service token, read without checking its signature, which is the real host's job. */
const serviceToken = z.object({ iss: z.string(), aud: z.string(), lxm: z.string() });

const LXM = 'org.atgrp.internal.approveAuthorization';

/**
 * A group host's OAuth authorization server, as group-host runs it, for web tests: an app's pushed request to sign in
 * as a group, its approval by a member through `approveAuthorization` with their service auth, and the token for the
 * group. A grant holds what was asked, less a space write for a space the group doesn't have yet. Tokens never expire,
 * and DPoP proofs and PKCE go unchecked.
 */
export class FakeGroupAuthorization {
	/** Every token revoked, in order. */
	readonly revoked: string[] = [];
	/** Who approved each grant, by access token. */
	readonly approvedBy = new Map<string, string>();
	/** An answer approveAuthorization gives in place of its own, as a broken host could. */
	answersApproval: (() => Response) | null = null;
	/** The scope of every request pushed, in order. */
	readonly asked: string[] = [];
	/** A group it names in every token, and grants for, in place of the one approved, as a hostile host could. */
	answersAs: string | null = null;
	private readonly pending = new Map<string, Pending>();
	private readonly codes = new Map<string, { group: string; member: string; scope: string }>();
	private issued = 0;

	constructor(private readonly host: GroupDirectory) {}

	/** The host's service DID, which group-host takes from its address. */
	get serviceDid(): string {
		return serviceDidFor(this.host.url, { localhostLoopback: false });
	}

	/** Approves the pending `requestUri` for `group` as `member`, as the console does: where the browser goes next. */
	approve(member: string, requestUri: string, group: string) {
		const request = this.pending.get(requestUri);

		if (!request) throw new GroupHostRefusal(400, 'InvalidRequest', 'no such request');

		if (request.group && request.group !== group) {
			throw new GroupHostRefusal(403, 'Forbidden', 'the app asked to sign in as another group');
		}

		if (this.host.rolesOf(group, member).length === 0) {
			throw new GroupHostRefusal(403, 'Forbidden', 'you hold no role in this group');
		}

		this.pending.delete(requestUri);
		const code = `code-${++this.issued}`;
		const granted = this.answersAs ?? group;
		this.codes.set(code, { group: granted, member, scope: this.narrow(request.scope, granted) });
		const redirect = new URL(request.redirectUri);
		redirect.search = new URLSearchParams({ state: request.state, iss: this.host.url, code }).toString();

		return { redirectUrl: redirect.toString() };
	}

	/** Answers `request` if it's one of the authorization server's, or null. */
	async handle(request: Request): Promise<Response | null> {
		const { url } = this.host;

		switch (new URL(request.url).pathname) {
			case '/.well-known/oauth-protected-resource':
				return Response.json({ resource: url, authorization_servers: [url] });
			case '/.well-known/oauth-authorization-server':
				return Response.json({
					issuer: url,
					authorization_endpoint: `${url}/oauth/authorize`,
					token_endpoint: `${url}/oauth/token`,
					revocation_endpoint: `${url}/oauth/revoke`,
					pushed_authorization_request_endpoint: `${url}/oauth/par`,
					require_pushed_authorization_requests: true,
					response_types_supported: ['code'],
					code_challenge_methods_supported: ['S256'],
					token_endpoint_auth_methods_supported: ['none'],
					dpop_signing_alg_values_supported: ['ES256'],
					client_id_metadata_document_supported: true
				});
			case '/oauth/par':
				return this.push(new URLSearchParams(await request.text()));
			case '/oauth/token':
				return this.token(new URLSearchParams(await request.text()));
			case '/oauth/revoke':
				this.revoked.push(new URLSearchParams(await request.text()).get('token') ?? '');

				return Response.json({});
			case `/xrpc/${LXM}`:
				return this.approveByServiceAuth(request);
			default:
				return null;
		}
	}

	private push(form: URLSearchParams): Response {
		const requestUri = `urn:ietf:params:oauth:request_uri:${++this.issued}`;
		const hint = form.get('login_hint');
		this.asked.push(form.get('scope') ?? '');

		this.pending.set(requestUri, {
			redirectUri: form.get('redirect_uri') ?? '',
			state: form.get('state') ?? '',
			scope: form.get('scope') ?? 'atproto',
			group: hint?.startsWith('did:') ? hint : null
		});

		return Response.json({ request_uri: requestUri, expires_in: 60 }, { status: 201 });
	}

	private token(form: URLSearchParams): Response {
		const code = form.get('code') ?? '';
		const granted = this.codes.get(code);

		if (!granted) return Response.json({ error: 'invalid_grant' }, { status: 400 });
		this.codes.delete(code);
		const accessToken = `access-${code}`;
		this.approvedBy.set(accessToken, granted.member);

		return Response.json({
			access_token: accessToken,
			refresh_token: `refresh-${code}`,
			token_type: 'DPoP',
			scope: granted.scope,
			sub: granted.group,
			expires_in: 3600
		});
	}

	private async approveByServiceAuth(request: Request): Promise<Response> {
		if (this.answersApproval) return this.answersApproval();
		const bearer = request.headers.get('authorization')?.replace(/^Bearer /, '') ?? '';
		const payload = serviceCaller(bearer);
		const body = approval.safeParse(await request.json());

		if (!payload?.success || payload.data.aud !== this.serviceDid || payload.data.lxm !== LXM) {
			return Response.json({ error: 'AuthMissing', message: 'service auth is required' }, { status: 401 });
		}

		if (!body.success) return Response.json({ error: 'InvalidRequest' }, { status: 400 });

		try {
			return Response.json(this.approve(payload.data.iss, body.data.requestUri, body.data.group));
		} catch (error) {
			if (!(error instanceof GroupHostRefusal)) throw error;

			return Response.json({ error: error.error, message: error.message }, { status: error.status });
		}
	}

	/** What a request for `scope` gets: its scopes with `self` as `group`, less writes in spaces `group` doesn't have. */
	private narrow(scope: string, group: string): string {
		return scope
			.split(' ')
			.flatMap((asked) => {
				const space = SpacePermission.fromString(asked);

				if (!space) return [asked];
				const writes = (space.collection ?? []).length > 0;

				return writes && !this.host.hasSpace(group, space.spaceType)
					? []
					: // SAFETY: groups here are the DIDs tests name, and the host answers only for those.
						[space.withResolvedAuthority(group as `did:${string}:${string}`).toString()];
			})
			.join(' ');
	}
}

/** A refusal the host answers an approval with. */
class GroupHostRefusal extends Error {
	constructor(
		readonly status: number,
		readonly error: string,
		message: string
	) {
		super(message);
	}
}

/** Who a service token says is calling, and for what, or null for one that isn't a JWT. */
function serviceCaller(jwt: string) {
	try {
		return serviceToken.safeParse(JSON.parse(Buffer.from(jwt.split('.')[1] ?? '', 'base64url').toString()));
	} catch {
		return null;
	}
}
