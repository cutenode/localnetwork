import { describe, expect, it } from 'vitest';
import { SCOPES } from './atproto/oauth';
import { profileWrites } from './profile-editor';

const did = 'did:plc:neon';

const root = 'did:plc:root';

describe('profileWrites', () => {
	it('lets a sign-in that holds the profile writes edit', () => {
		expect(profileWrites({ grantedScope: SCOPES.base, publicWrites: 1 }, did, root)).toEqual({
			signedOut: false,
			unsupported: false
		});
	});

	it('asks to sign in again when the grant lacks them, or there is none on file', () => {
		expect(profileWrites({ grantedScope: 'atproto', publicWrites: 1 }, did, root)).toEqual({
			signedOut: true,
			unsupported: false
		});
		// Accounts from before the app kept whether the public writes were granted.
		expect(profileWrites({ grantedScope: 'atproto', publicWrites: null }, did, root)).toEqual({
			signedOut: true,
			unsupported: false
		});
		expect(profileWrites(undefined, did, root)).toEqual({ signedOut: true, unsupported: false });
	});

	it("doesn't offer a sign-in the server already refused the writes to, which would only come back here", () => {
		expect(profileWrites({ grantedScope: 'atproto', publicWrites: 0 }, did, root)).toEqual({
			signedOut: false,
			unsupported: true
		});
	});
});
