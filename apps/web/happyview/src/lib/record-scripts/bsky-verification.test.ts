import { describe, expect, it } from 'internal.test';
import { keepVerification } from './bsky-verification';

const ROOT = 'did:plc:root';

describe('keepVerification', () => {
	it("should keep the root's verifications as written", () => {
		expect(keepVerification({ did: ROOT }, ROOT)).toBe(true);
	});

	it("should skip another account's verifications", () => {
		expect(keepVerification({ did: 'did:plc:other' }, ROOT)).toBeNull();
	});
});
