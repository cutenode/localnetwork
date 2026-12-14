import type { AccountView, RequestKind, RequestView, Viewer } from '#lib/types.ts';

/** Made-up accounts and their requests, for the request and staff pages' tests. */

export const ada: Viewer = {
	did: 'did:plc:ada',
	handle: 'ada.test',
	roles: ['admin'],
	isAdmin: true,
	isStaff: true,
	spacesCapable: true
};

export const neon: AccountView = { did: 'did:plc:neon', handle: 'neon.test' };

export const harbour: AccountView = { did: 'did:plc:harbour', handle: 'harbour.test' };

/** A request from neon.test: a listing of their own profile unless overridden. */
export const request = (kind: RequestKind, overrides: Partial<RequestView> = {}): RequestView => ({
	uri: `at:space/did:plc:root/computer.localnetwork.space.moderation/main/${neon.did}/computer.localnetwork.moderation.request/3k${kind}`,
	cid: 'c',
	rkey: `3k${kind}`,
	kind,
	status: 'pending',
	requester: neon,
	repoDid: neon.did,
	venue: null,
	performer: null,
	record:
		kind === 'list'
			? {
					kind,
					listing: { subject: `at://${neon.did}/computer.localnetwork.profile/self`, cid: 'bafyprofile' },
					createdAt: '2026-10-01T00:00:00Z'
				}
			: {
					kind,
					claim: { relationship: 'owner', evidence: 'Our website lists me' },
					createdAt: '2026-10-01T00:00:00Z'
				},
	createdAt: '2026-10-01T00:00:00Z',
	updatedAt: '2026-10-01T00:00:00Z',
	decision: null,
	deletedAt: null,
	...overrides
});
