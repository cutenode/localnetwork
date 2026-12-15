import type { P256Keypair } from '@atproto/crypto';
import type { LexMap } from '@atproto/lex-data';
import { z } from 'zod';
import { spaceUri } from '../atproto/spaces';
import { FakeSpaceHost, HostIdentity } from './space-host';

/** The space a group keeps its roster in, readable by its members. */
export const MEMBERS_SPACE = 'org.atgrp.members';

/** A member's roles, keyed by the member's DID. */
export const MEMBERSHIP = 'org.atgrp.membership';

/** A role and its group-wide grants, keyed by role ID. */
export const ROLE = 'org.atgrp.role';

/** A request body that names its space, as authorizeSpaceSync's does. */
const spaceRequest = z.object({ space: z.string() });

export type GroupRole = {
	displayName?: string;
	description?: string;
	permissions?: string[];
	canAssign?: string[];
	default?: boolean;
	bot?: boolean;
};

/**
 * A group host, as bluesky-social/group-host is to the site, for web tests. Each group is a DID that is the authority
 * of its spaces and their one writer, since the host writes for the group. Its members space (`org.atgrp.members`,
 * key `self`) holds an `org.atgrp.membership` per member and an `org.atgrp.role` per role, as the host keeps them.
 * Each space speaks the spaces protocol through its own FakeSpaceHost, and a request goes to the space it names.
 */
export class FakeGroupHost {
	readonly url = 'https://groups.test';
	/** Each group's KEM key, one across all of its spaces. */
	private readonly kems = new Map<string, P256Keypair>();
	/** By space URI. */
	private readonly spaces = new Map<string, FakeSpaceHost>();
	readonly identity = new HostIdentity(this);

	kemKey(did: string): string | null {
		return this.kems.get(did)?.did() ?? null;
	}

	/** `group`'s space of `type` and key `skey`, made on first use, for a test to write into or misconfigure. */
	async space(group: string, type: string, skey = 'self'): Promise<FakeSpaceHost> {
		const uri = spaceUri(group, type, skey);
		const existing = this.spaces.get(uri);

		if (existing) return existing;
		const created = await FakeSpaceHost.create(uri, this.kems);
		this.spaces.set(uri, created);

		return created;
	}

	/** Gives `member` exactly `roles` in `group`, as admitting them or assigning a role does. */
	async setMember(group: string, member: string, roles: string[], createdAt = new Date().toISOString()): Promise<void> {
		await (
			await this.space(group, MEMBERS_SPACE)
		).put(group, MEMBERSHIP, member, { $type: MEMBERSHIP, roles, createdAt });
	}

	/** Takes `member` out of `group`, as leaving or ejecting does. */
	async removeMember(group: string, member: string): Promise<void> {
		await (await this.space(group, MEMBERS_SPACE)).delete(group, MEMBERSHIP, member);
	}

	async setRole(group: string, id: string, role: GroupRole): Promise<void> {
		await (await this.space(group, MEMBERS_SPACE)).put(group, ROLE, id, { $type: ROLE, ...role } satisfies LexMap);
	}

	async removeRole(group: string, id: string): Promise<void> {
		await (await this.space(group, MEMBERS_SPACE)).delete(group, ROLE, id);
	}

	readonly fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
		const request = new Request(input, init);
		const posted = request.method === 'POST' ? spaceRequest.safeParse(await request.clone().json()) : null;
		const asked = new URL(request.url).searchParams.get('space') ?? (posted?.success ? posted.data.space : null);
		const host = asked ? this.spaces.get(asked) : undefined;

		if (!host) return Response.json({ error: 'InvalidRequest' }, { status: 400 });

		return host.fetch(request);
	};
}
